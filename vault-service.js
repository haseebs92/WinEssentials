// Vault service: every vault operation the UI can ask for, as IPC handlers in the main process.
// The UI (panel tab, vault window) never holds the key; it gets item summaries, and full items only on request.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Vault, generate } = require('./vault');
const { TYPES, normalize, searchText, displayTitle, strength } = require('./vault-schema');
const totp = require('./totp');
const { importCsv, exportCsv, fingerprint, hostOf } = require('./vault-io');

const TRASH_DAYS = 30;
const REAUTH_MS = 2 * 60 * 1000;   // sensitive actions need the master password again after this
const MIN_MASTER = 10;

// Site icon for a login, straight from the site: its <link rel=icon> (largest first), then /favicon.ico,
// then DuckDuckGo's icon service. Returned as a data: URL (the vault pages only allow data: images).
const ICON_TYPES = [[/^\x89PNG/, 'image/png'], [/^\xff\xd8/, 'image/jpeg'], [/^GIF8/, 'image/gif'], [/^\0\0\x01\0/, 'image/x-icon'],
  [/^RIFF....WEBP/s, 'image/webp'], [/^\s*(<\?xml[^>]*>\s*)?<svg/i, 'image/svg+xml']];
async function fetchIcon(host) {
  const get = u => fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' } })
    .then(r => { if (!r.ok) throw new Error(r.status); return r; });
  const links = [];
  try {
    const r = await get(`https://${host}/`);
    const html = (await r.text()).slice(0, 500000);
    for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
      const attr = n => (tag.match(new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')) || []).slice(1).find(x => x != null) || '';
      const rel = attr('rel').toLowerCase();
      if (!/\bicon\b|apple-touch-icon/.test(rel) || /mask-icon/.test(rel) || !attr('href')) continue;
      try { links.push({ url: new URL(attr('href').replace(/&amp;/g, '&'), r.url).href, size: parseInt(attr('sizes')) || (/apple/.test(rel) ? 180 : 16) }); } catch {}
    }
  } catch {}
  // smallest icon that's still sharp at 2x tile size first (keeps the synced vault small), then the biggest of the rest
  links.sort((a, b) => ((b.size >= 64) - (a.size >= 64)) || (a.size >= 64 ? a.size - b.size : b.size - a.size));
  const tries = [...links.map(l => l.url), `https://${host}/favicon.ico`, `https://icons.duckduckgo.com/ip3/${host}.ico`];
  for (const u of tries.slice(0, 6)) {
    try {
      if (u.startsWith('data:image/')) return u.length < 150000 ? u : '';
      if (!/^https:/.test(u)) continue;
      const buf = Buffer.from(await (await get(u)).arrayBuffer());
      const type = buf.length > 40 && buf.length < 100000 && (ICON_TYPES.find(([re]) => re.test(buf.toString('latin1', 0, 300))) || [])[1];
      if (type) return `data:${type};base64,${buf.toString('base64')}`;
    } catch {}
  }
  return '';
}
const ICON_RETRY = 7 * 864e5;

function createVaultService({ ipcMain, shell, file, settings, copySecret, broadcast, dialogs, drive }) {
  const vault = new Vault(file);
  let lockTimer, reauthUntil = 0, failures = 0, blockedUntil = 0, lastGenerated = '';

  // ---------- lifecycle ----------
  function lock() {
    clearTimeout(lockTimer);
    reauthUntil = 0;
    clearTimeout(syncTimer); clearInterval(syncEvery);
    if (!vault.unlocked) return;
    vault.lock();
    broadcast('vault-locked');
  }
  function touch() { // auto-lock after N idle minutes of vault activity
    clearTimeout(lockTimer);
    if (vault.unlocked) lockTimer = setTimeout(lock, settings().vaultLock * 60000);
  }

  // Older vaults: flat v1 logins without types/folders/trash. Normalize everything once after unlock.
  function migrate() {
    const d = vault.data;
    const before = JSON.stringify(d);
    d.items = (d.items || []).map(normalize);
    d.folders = (d.folders || []).filter(f => f && f.id && f.name).map(f => ({ id: String(f.id), name: String(f.name).slice(0, 100) }));
    d.schema = 2;
    const cutoff = Date.now() - TRASH_DAYS * 864e5;  // trash empties itself after 30 days
    d.items = d.items.filter(it => !it.deletedAt || it.deletedAt > cutoff);
    if (JSON.stringify(d) !== before || vault.fileVersion !== 2) vault.save();
  }

  // ---------- helpers ----------
  const need = () => { if (!vault.unlocked) throw new Error('Vault is locked.'); };
  const items = () => vault.data.items;
  const folderName = id => (vault.data.folders.find(f => f.id === id) || {}).name || '';
  const find = id => { const it = items().find(x => x.id === id); if (!it) throw new Error('Item not found.'); return it; };
  const needReauth = () => { if (Date.now() > reauthUntil) throw Object.assign(new Error('Confirm your master password to continue.'), { reauth: true }); };

  function summary(it) {
    const s = { id: it.id, type: it.type, title: displayTitle(it), subtitle: TYPES[it.type].subtitle(it), url: it.url || '',
      favorite: it.favorite, folderId: it.folderId, tags: it.tags, created: it.created, updated: it.updated,
      lastUsed: it.lastUsed, deletedAt: it.deletedAt, search: searchText(it, folderName(it.folderId)) };
    // what the list/panel needs to show quick-copy buttons, without sending the secrets themselves
    s.copyable = TYPES[it.type].fields.filter(f => f.copy && it[f.key]).map(f => f.key);
    s.username = it.type === 'login' ? it.username : '';
    s.hasPassword = it.type === 'login' && !!it.password;
    s.hasTotp = it.type === 'login' && !!it.totp;
    return s;
  }
  const listing = () => ({ items: items().map(summary), folders: vault.data.folders });

  // ---------- IPC ----------
  // { passive: true } = polling calls that must not count as activity (else auto-lock never fires)
  const handle = (name, fn, { passive } = {}) => ipcMain.handle(name, async (_e, arg) => {
    try {
      const out = await fn(arg || {});
      if (!passive) touch();
      return out || {};
    } catch (e) { return { error: e.message, reauth: !!e.reauth }; } // messages only; never secrets, never logged
  });

  handle('vault-status', () => ({
    status: vault.unlocked ? 'unlocked' : vault.exists() ? 'locked' : 'none',
    lock: settings().vaultLock, clear: settings().clipClear, minMaster: MIN_MASTER,
  }));

  handle('vault-create', async ({ password }) => {
    password = String(password || '');
    if (password.length < MIN_MASTER) throw new Error(`Use at least ${MIN_MASTER} characters.`);
    if (strength(password).score < 2) throw new Error('That master password is too easy to guess. Try a longer phrase.');
    await vault.create(password, { schema: 2, items: [], folders: [] });
    reauthUntil = Date.now() + REAUTH_MS;
    startSync();
    return listing();
  });

  // Offline guessing against vault.json is limited by scrypt; this slows guessing through the UI too.
  handle('vault-unlock', async ({ password }) => {
    const wait = blockedUntil - Date.now();
    if (wait > 0) throw new Error(`Too many attempts. Try again in ${Math.ceil(wait / 1000)}s.`);
    try { await vault.unlock(String(password || '')); }
    catch (e) {
      if (/Wrong master password/.test(e.message) && ++failures >= 3) blockedUntil = Date.now() + Math.min(2 ** (failures - 3) * 1000, 60000);
      throw e;
    }
    failures = 0;
    reauthUntil = Date.now() + REAUTH_MS;
    migrate();
    startSync();
    return listing();
  });

  handle('vault-lock', () => lock());

  handle('vault-reauth', async ({ password }) => {
    need();
    if (!(await vault.verify(String(password || '')))) throw new Error('Wrong master password.');
    reauthUntil = Date.now() + REAUTH_MS;
  });

  handle('vault-list', () => { need(); return listing(); });
  handle('vault-get', ({ id }) => { need(); return { item: structuredClone(find(id)) }; });

  handle('vault-save', ({ item }) => {
    need();
    if (!item || typeof item !== 'object') throw new Error('Nothing to save.');
    const now = Date.now();
    const old = item.id && items().find(x => x.id === item.id);
    const next = normalize({ ...(old || {}), ...item, id: old ? old.id : crypto.randomUUID(),
      history: old ? old.history : [], created: old ? old.created : now, updated: now,
      lastUsed: old ? old.lastUsed : 0, deletedAt: old ? old.deletedAt : 0 });
    next.custom = next.custom.map(c => ({ ...c, id: c.id || crypto.randomUUID() }));
    if (next.folderId && !vault.data.folders.some(f => f.id === next.folderId)) next.folderId = null;
    if (next.totp) totp.parse(next.totp); // reject a mistyped authenticator key now, not when a code is needed
    if (!displayTitle(next).trim() || (!next.title.trim() && next.type !== 'login')) throw new Error('Give it a name.');
    // password history: keep what it was before every change
    if (old && old.type === 'login' && old.password && old.password !== next.password) {
      next.history = [{ password: old.password, changedAt: now }, ...old.history].slice(0, 20);
    }
    if (old) Object.assign(old, next); else items().push(next);
    vault.save();
    return { ...listing(), id: next.id };
  });

  const mutate = (id, fn) => { need(); const it = find(id); fn(it); it.updated = Date.now(); vault.save(); return listing(); };
  handle('vault-favorite', ({ id }) => mutate(id, it => { it.favorite = !it.favorite; }));
  handle('vault-trash', ({ id }) => mutate(id, it => { it.deletedAt = Date.now(); }));
  handle('vault-restore', ({ id }) => mutate(id, it => { it.deletedAt = 0; }));
  handle('vault-purge', ({ id }) => {
    need(); needReauth();
    const it = find(id);
    if (!it.deletedAt) throw new Error('Move it to the trash first.');
    tombstone([it.id]);
    vault.data.items = items().filter(x => x !== it);
    vault.save();
    return listing();
  });
  handle('vault-empty-trash', () => {
    need(); needReauth();
    tombstone(items().filter(x => x.deletedAt).map(x => x.id));
    vault.data.items = items().filter(x => !x.deletedAt);
    vault.save();
    return listing();
  });
  // panel tab: delete = move to trash, restorable from the vault window
  handle('vault-delete', ({ id }) => mutate(id, it => { it.deletedAt = Date.now(); }));

  handle('vault-folder-save', ({ id, name }) => {
    need();
    name = String(name || '').trim().slice(0, 100);
    if (!name) throw new Error('Give the folder a name.');
    if (vault.data.folders.some(f => f.name.toLowerCase() === name.toLowerCase() && f.id !== id)) throw new Error('A folder with that name already exists.');
    const f = id && vault.data.folders.find(x => x.id === id);
    if (f) f.name = name; else vault.data.folders.push({ id: crypto.randomUUID(), name });
    vault.save();
    return listing();
  });
  handle('vault-folder-delete', ({ id }) => { // items stay, they just leave the folder
    need();
    vault.data.folders = vault.data.folders.filter(f => f.id !== id);
    for (const it of items()) if (it.folderId === id) it.folderId = null;
    vault.save();
    return listing();
  });

  // Copy a field (or custom field / history entry) without the renderer having to hold it.
  handle('vault-copy', ({ id, field, customId, historyIndex }) => {
    need();
    const it = find(id);
    let v;
    if (customId) v = (it.custom.find(c => c.id === customId) || {}).value;
    else if (historyIndex != null) v = (it.history[historyIndex] || {}).password;
    else if (field === 'totp' && it.totp) v = totp.code(it.totp).code;
    else if (TYPES[it.type].fields.some(f => f.key === field && f.copy)) v = it[field];
    if (!v) throw new Error('Nothing to copy.');
    copySecret(v, settings().clipClear);
    it.lastUsed = Date.now();
    vault.save();
    return listing();
  });

  // Current code only; the authenticator key itself never leaves this process for this call.
  handle('vault-totp', ({ id }) => { need(); const it = find(id); if (!it.totp) throw new Error('No authenticator key.'); return totp.code(it.totp); }, { passive: true });

  handle('vault-open', ({ id }) => {
    need();
    const it = find(id);
    let u = (it.url || '').trim();
    if (u && !/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
    if (!/^https?:\/\//i.test(u)) throw new Error('No website saved for this item.');
    shell.openExternal(u);
    it.lastUsed = Date.now();
    vault.save();
    return listing();
  });

  // Generator works while locked too (nothing secret involved). The last result can be copied safely.
  handle('vault-generate', opts => { lastGenerated = generate(opts); return { password: lastGenerated, strength: strength(lastGenerated) }; });
  handle('vault-copy-generated', () => { if (!lastGenerated) throw new Error('Generate a password first.'); copySecret(lastGenerated, settings().clipClear); });
  handle('vault-strength', ({ password }) => strength(password)); // for the master password field before a vault exists

  handle('vault-change', async ({ current, next }) => {
    need();
    next = String(next || '');
    if (next.length < MIN_MASTER) throw new Error(`Use at least ${MIN_MASTER} characters.`);
    if (strength(next).score < 2) throw new Error('That master password is too easy to guess. Try a longer phrase.');
    if (drive.account()) await sync().catch(() => {}); // take in other devices' edits before re-keying
    await vault.changePassword(String(current || ''), next);
    reauthUntil = Date.now() + REAUTH_MS;
    if (drive.account()) await push().catch(e => { syncError = e.message; });
  });

  // ---------- backup, restore, import, export ----------
  const stamp = () => new Date().toISOString().slice(0, 10);
  const looksLikeVault = p => {
    try { const f = JSON.parse(fs.readFileSync(p, 'utf8')); return !!(f && f.kdf && f.iv && f.tag && f.data && (f.v === 1 || f.v === 2)); } catch { return false; }
  };
  const BACKUP = [{ name: 'Clipboard Panel backup', extensions: ['cpvault'] }, { name: 'All files', extensions: ['*'] }];

  // Backup = the encrypted vault file itself, so it's protected by the master password at backup time.
  handle('vault-backup', async () => {
    need();
    vault.save();
    const to = await dialogs.save({ title: 'Save encrypted backup', defaultPath: `Passwords backup ${stamp()}.cpvault`, filters: BACKUP });
    if (!to) return { cancelled: true };
    fs.copyFileSync(file, to);
    return { path: to };
  });

  // New PC: put a backup in place as the vault, then unlock it with that backup's master password.
  handle('vault-backup-install', async () => {
    if (vault.exists()) throw new Error('A vault already exists here. Unlock it and use Restore to merge the backup in.');
    const from = await dialogs.open({ title: 'Choose a backup', filters: BACKUP });
    if (!from) return { cancelled: true };
    if (!looksLikeVault(from)) throw new Error('That file isn’t a Clipboard Panel backup.');
    fs.copyFileSync(from, file);
    return { restored: true };
  });

  // Existing vault: merge a backup in. Newer edits win; nothing is deleted.
  let pendingRestore = null;
  handle('vault-backup-pick', async () => {
    need();
    const from = await dialogs.open({ title: 'Choose a backup to merge', filters: BACKUP });
    if (!from) return { cancelled: true };
    if (!looksLikeVault(from)) throw new Error('That file isn’t a Clipboard Panel backup.');
    pendingRestore = from;
    return { name: path.basename(from) };
  });
  handle('vault-backup-merge', async ({ password }) => {
    need();
    if (!pendingRestore) throw new Error('Choose a backup first.');
    const b = new Vault(pendingRestore);
    try { await b.unlock(String(password || '')); } catch (e) { throw new Error(/Wrong/.test(e.message) ? 'Wrong password for that backup.' : e.message); }
    const data = b.data; b.lock(); pendingRestore = null;
    const { added, updated } = mergeIn(data);
    vault.save();
    return { ...listing(), added, updated };
  });

  handle('vault-import', async () => {
    need();
    const from = await dialogs.open({ title: 'Import passwords (CSV)', filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (!from) return { cancelled: true };
    if (fs.statSync(from).size > 50 * 1024 * 1024) throw new Error('That file is too large to be a password export.');
    const { format, items: incoming } = importCsv(fs.readFileSync(from, 'utf8'));
    const seen = new Set(items().filter(x => !x.deletedAt).map(fingerprint));
    let added = 0, skipped = 0;
    for (const raw of incoming) {
      let folderId = null;
      if (raw.folder) {
        let f = vault.data.folders.find(x => x.name.toLowerCase() === String(raw.folder).toLowerCase());
        if (!f) { f = { id: crypto.randomUUID(), name: String(raw.folder).slice(0, 100) }; vault.data.folders.push(f); }
        folderId = f.id;
      }
      const it = normalize({ ...raw, id: crypto.randomUUID(), folderId, created: Date.now(), updated: Date.now() });
      it.custom = it.custom.map(c => ({ ...c, id: crypto.randomUUID() }));
      if (it.totp) { try { totp.parse(it.totp); } catch { it.notes = (it.notes ? it.notes + '\n' : '') + 'Imported authenticator key (invalid): ' + it.totp; it.totp = ''; } }
      const fp = fingerprint(it);
      if (seen.has(fp)) { skipped++; continue; }
      seen.add(fp); items().push(it); added++;
    }
    vault.save();
    return { ...listing(), format, added, skipped };
  });

  // Plain-text export: master password required again; the UI warns before calling this.
  handle('vault-export-csv', async () => {
    need(); needReauth();
    const to = await dialogs.save({ title: 'Export (unencrypted CSV)', defaultPath: `Passwords export ${stamp()}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (!to) return { cancelled: true };
    fs.writeFileSync(to, '\uFEFF' + exportCsv(items(), vault.data.folders), 'utf8');
    return { path: to, count: items().filter(x => !x.deletedAt).length };
  });

  // ---------- merge (backups and Google Drive sync) ----------
  // Items are matched by id; the more recently edited copy wins. Purged ids are remembered (tombstones) so a
  // permanent delete on one device isn't undone by another device's copy. Folder renames/deletes stay local.
  function tombstone(ids) { vault.data.purged = [...new Set([...(vault.data.purged || []), ...ids])].slice(-5000); }
  function mergeIn(data) {
    let added = 0, updated = 0;
    tombstone(data.purged || []);
    const gone = new Set(vault.data.purged);
    vault.data.items = items().filter(x => !gone.has(x.id));
    for (const f of data.folders || []) if (f && f.id && !vault.data.folders.some(x => x.id === f.id)) vault.data.folders.push({ id: String(f.id), name: String(f.name || 'Folder').slice(0, 100) });
    for (const raw of data.items || []) {
      if (!raw || gone.has(raw.id)) continue;
      const it = normalize(raw);
      const cur = items().find(x => x.id === it.id);
      if (!cur) { items().push(it); added++; } else if (it.updated > cur.updated) { Object.assign(cur, it); updated++; }
      else if (it.lastUsed > cur.lastUsed) cur.lastUsed = it.lastUsed;
    }
    const icons = vault.data.icons || (vault.data.icons = {});
    for (const [h, v] of Object.entries(data.icons || {})) if (v && (!icons[h] || (!icons[h].src && v.src))) icons[h] = v;
    return { added, updated };
  }
  // Same content regardless of order (two devices can hold the same items in a different order).
  const byId = a => [...a].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const digest = d => JSON.stringify([byId((d.items || []).map(normalize)), byId(d.folders || []), [...(d.purged || [])].sort(),
    Object.entries(d.icons || {}).filter(([, v]) => v && v.src).map(([h]) => h).sort()]);

  // ---------- Google Drive sync ----------
  // The encrypted vault file is the unit of sync: pull Drive's copy, merge it in, push the result back.
  // Runs on unlock, a few seconds after every change, and every 5 minutes while unlocked.
  let syncTimer, syncEvery, syncing = null, quiet = false, lastSync = 0, syncError = '', needPassword = false;
  const syncState = () => ({ configured: drive.configured(), account: drive.account(), lastSync, error: syncError, needPassword });
  vault.onSave = () => { if (!quiet && drive.account()) { clearTimeout(syncTimer); syncTimer = setTimeout(background, 4000); } };
  function startSync() {
    clearInterval(syncEvery);
    if (!drive.account()) return;
    syncEvery = setInterval(background, 5 * 60000);
    background();
  }
  function background() {
    if (!vault.unlocked || !drive.account()) return;
    sync().catch(() => {}).finally(() => broadcast('vault-sync', syncState()));
  }
  const quietly = fn => { quiet = true; try { return fn(); } finally { quiet = false; } };
  async function push() { await drive.upload(fs.readFileSync(file, 'utf8')); lastSync = Date.now(); syncError = ''; }
  function sync(password) {
    if (syncing) return syncing;
    syncing = (async () => {
      need();
      try {
        const text = await drive.download();
        need(); // could have locked while downloading
        let changed = !text;
        if (text) {
          let f; try { f = JSON.parse(text); } catch { throw new Error('The vault copy on Google Drive is damaged.'); }
          const o = await vault.open(f, password);               // throws needPassword if Drive's copy has another master password
          const adopted = o.key !== vault.key;
          if (adopted) { vault.adopt(o); changed = true; } // it was changed on another device: use the new one here too
          const before = digest(vault.data);
          mergeIn(o.data);
          const after = digest(vault.data);
          if (after !== before || adopted) quietly(() => vault.save());
          if (after !== before) broadcast('vault-changed');
          changed = changed || after !== digest(o.data);
        }
        if (changed) await push();
        lastSync = Date.now(); syncError = ''; needPassword = false;
      } catch (e) {
        needPassword = !!e.needPassword;
        syncError = needPassword ? 'The vault on Google Drive has a different master password (it was probably changed on another device).' : e.message;
        throw e;
      }
    })().finally(() => { syncing = null; });
    return syncing;
  }

  handle('vault-sync-state', () => syncState(), { passive: true });
  handle('vault-sync', async ({ password }) => { await sync(password == null ? undefined : String(password)); return { ...listing(), sync: syncState() }; });
  handle('vault-drive-connect', async () => {
    need();
    await drive.connect();
    startSync();
    try { await sync(); } catch (e) { if (!e.needPassword) throw e; }
    return { ...listing(), sync: syncState() };
  });
  handle('vault-drive-disconnect', async () => {
    clearInterval(syncEvery); clearTimeout(syncTimer);
    await drive.disconnect();
    lastSync = 0; syncError = ''; needPassword = false;
    return { sync: syncState() };
  });
  // New device: sign in, put the Drive copy in place as the vault, then unlock it with its master password.
  handle('vault-drive-restore', async () => {
    if (vault.exists()) throw new Error('A vault already exists here. Unlock it, then connect Google Drive in Settings to sync.');
    if (!drive.account()) await drive.connect();
    const text = await drive.download();
    if (!text) throw new Error(`There's no vault on Google Drive for ${drive.account()} yet. Connect it from the device that has your passwords first.`);
    fs.writeFileSync(file, text);
    if (!looksLikeVault(file)) { fs.rmSync(file, { force: true }); throw new Error('The vault copy on Google Drive is damaged.'); }
    return { restored: true, account: drive.account() };
  });

  // ---------- site icons (cached inside the encrypted vault, so the site list never sits on disk in the clear) ----------
  // ponytail: icons are stored as fetched (~2-40KB each, multi-size .ico files are the big ones); downscale with
  // nativeImage in main.js if vaults with hundreds of logins get slow to save or sync.
  const iconJobs = new Map();
  let iconSave;
  handle('vault-icon', async ({ url }) => {
    need();
    const host = hostOf(String(url || ''));
    if (!host || !host.includes('.') || /^[\d.]+$|^\[|localhost$|\.local$/i.test(host)) return { src: '' };
    const icons = vault.data.icons || (vault.data.icons = {});
    const hit = icons[host];
    if (hit && (hit.src || Date.now() - hit.at < ICON_RETRY)) return { src: hit.src };
    if (!iconJobs.has(host)) iconJobs.set(host, fetchIcon(host).finally(() => iconJobs.delete(host)));
    const src = await iconJobs.get(host);
    if (!vault.unlocked) return { src };
    (vault.data.icons || (vault.data.icons = {}))[host] = { src, at: Date.now() };
    clearTimeout(iconSave);
    iconSave = setTimeout(() => { if (vault.unlocked) vault.save(); }, 3000); // one write for a burst of icons
    return { src };
  }, { passive: true });

  // ---------- browser autofill (called by autofill-server.js, never by pages) ----------
  // A login matches a page when both share the same site (registrable domain), e.g. github.com matches
  // gist.github.com, but github.com.evil.io does not. Only logins for the page's own site are ever returned.
  const SLD = new Set(['co', 'com', 'net', 'org', 'gov', 'ac', 'edu']);
  const site = host => { const p = host.split('.'); return p.length > 2 && SLD.has(p[p.length - 2]) && p[p.length - 1].length === 2 ? p.slice(-3).join('.') : p.slice(-2).join('.'); };
  const siteOf = h => (/^\d+(\.\d+){3}$/.test(h) ? h : site(h)); // IP addresses only match themselves
  const pageSite = url => { if (!/^https?:\/\//i.test(String(url))) return ''; const h = hostOf(url); return h ? siteOf(h) : ''; };
  const matchesPage = (it, url) => { const p = pageSite(url); const h = hostOf(it.url || ''); return !!p && !!h && siteOf(h) === p; };
  const autofill = {
    status: () => (vault.unlocked ? 'unlocked' : vault.exists() ? 'locked' : 'none'),
    list(url) {
      need();
      touch();
      return items().filter(it => !it.deletedAt && it.type === 'login' && (it.username || it.password) && matchesPage(it, url))
        .sort((a, b) => b.lastUsed - a.lastUsed || a.title.localeCompare(b.title))
        .map(it => ({ id: it.id, title: displayTitle(it), username: it.username }));
    },
    fill(id, url) {
      need();
      const it = find(id);
      if (it.deletedAt || it.type !== 'login' || !matchesPage(it, url)) throw new Error('That login isn’t for this site.');
      it.lastUsed = Date.now();
      vault.save();
      touch();
      return { username: it.username, password: it.password, totp: it.totp ? totp.code(it.totp).code : '', site: pageSite(url) };
    },
  };

  return { lock, touch, autofill, get unlocked() { return vault.unlocked; } };
}

module.exports = { createVaultService };
