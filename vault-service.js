// Vault service: every vault operation the UI can ask for, as IPC handlers in the main process.
// The UI (panel tab, vault window) never holds the key; it gets item summaries, and full items only on request.
const crypto = require('crypto');
const { Vault, generate } = require('./vault');
const { TYPES, normalize, searchText, displayTitle, strength } = require('./vault-schema');

const TRASH_DAYS = 30;
const REAUTH_MS = 2 * 60 * 1000;   // sensitive actions need the master password again after this
const MIN_MASTER = 10;

function createVaultService({ ipcMain, shell, file, settings, copySecret, broadcast }) {
  const vault = new Vault(file);
  let lockTimer, reauthUntil = 0, failures = 0, blockedUntil = 0, lastGenerated = '';

  // ---------- lifecycle ----------
  function lock() {
    clearTimeout(lockTimer);
    reauthUntil = 0;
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
    return s;
  }
  const listing = () => ({ items: items().map(summary), folders: vault.data.folders });

  // ---------- IPC ----------
  const handle = (name, fn) => ipcMain.handle(name, async (_e, arg) => {
    try {
      const out = await fn(arg || {});
      touch();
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
    if (!displayTitle(next).trim() || (!next.title.trim() && next.type !== 'login')) throw new Error('Give it a name.');
    // password history: keep what it was before every change
    if (old && old.type === 'login' && old.password && old.password !== next.password) {
      next.history = [{ password: old.password, changedAt: now }, ...old.history].slice(0, 20);
    }
    if (old) Object.assign(old, next); else items().push(next);
    vault.save();
    return { ...listing(), id: next.id };
  });

  const mutate = (id, fn) => { need(); fn(find(id)); vault.save(); return listing(); };
  handle('vault-favorite', ({ id }) => mutate(id, it => { it.favorite = !it.favorite; }));
  handle('vault-trash', ({ id }) => mutate(id, it => { it.deletedAt = Date.now(); }));
  handle('vault-restore', ({ id }) => mutate(id, it => { it.deletedAt = 0; }));
  handle('vault-purge', ({ id }) => {
    need(); needReauth();
    const it = find(id);
    if (!it.deletedAt) throw new Error('Move it to the trash first.');
    vault.data.items = items().filter(x => x !== it);
    vault.save();
    return listing();
  });
  handle('vault-empty-trash', () => {
    need(); needReauth();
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
    else if (TYPES[it.type].fields.some(f => f.key === field && f.copy)) v = it[field];
    if (!v) throw new Error('Nothing to copy.');
    copySecret(v, settings().clipClear);
    it.lastUsed = Date.now();
    vault.save();
    return listing();
  });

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
    await vault.changePassword(String(current || ''), next);
    reauthUntil = Date.now() + REAUTH_MS;
  });

  return { lock, touch, get unlocked() { return vault.unlocked; } };
}

module.exports = { createVaultService };
