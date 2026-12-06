const P = {
  clip: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4M12 16h4M8 11h.01M8 16h.01"/>',
  shot: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><rect x="7" y="8" width="10" height="8" rx="1.5"/>',
  search: '<circle cx="11" cy="11" r="7.5"/><path d="m21 21-4.3-4.3"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  all: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  text: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M16 13H8M16 17H8M10 9H8"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  file: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  collapse: '<path d="m11 17-5-5 5-5M18 17l-5-5 5-5"/>',
  vault: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r="1.2"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  regen: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  star: '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>',
};
const ico = n => `<svg viewBox="0 0 24 24">${P[n]}</svg>`;
const $ = id => document.getElementById(id);
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fileUrl = p => 'file:///' + encodeURI(p.replace(/\\/g, '/')).replace(/#/g, '%23');
const fmtSize = b => b > 1e6 ? (b / 1048576).toFixed(1) + ' MB' : b > 1e3 ? Math.round(b / 1024) + ' KB' : b + ' B';

const FILTERS = [['all', 'All'], ['image', 'Images'], ['text', 'Text'], ['link', 'Links'], ['file', 'Files'], ['pinned', 'Pinned']];
let D = null, view = 'clip', filter = 'all', keep = false;

document.querySelectorAll('.nav').forEach(b => {
  b.innerHTML = ico(b.dataset.view === 'search' ? 'search' : b.dataset.view);
  b.onclick = () => setView(b.dataset.view);
});
function setView(v) {
  if (v !== view) { view = v; $('q').value = ''; }
  render();
  if (view === 'search') { runSearch(); $('q').focus(); }
  if (view === 'vault') vaultRefresh();
}
$('collapse').innerHTML = ico('collapse');
$('keep').innerHTML = ico('pin'); $('gear').innerHTML = ico('gear'); $('close').innerHTML = ico('x'); $('sIco').innerHTML = ico('search');
$('chips').innerHTML = FILTERS.map(([k, l]) => `<button class="chip" data-f="${k}">${ico(k === 'pinned' ? 'pin' : k)}<span>${l}</span></button>`).join('');
$('chips').onclick = e => { const c = e.target.closest('.chip'); if (c) { filter = c.dataset.f; render(); } };
$('collapse').onclick = $('close').onclick = () => api.send('hide');
$('keep').onclick = () => { keep = !keep; $('keep').classList.toggle('on', keep); api.send('keepOpen', keep); };
$('q').oninput = () => view === 'search' ? runSearch() : view === 'vault' ? drawVault() : render();
addEventListener('focus', () => { if (view === 'search') $('q').focus(); });

$('gear').onclick = () => {
  loadHotkeys();
  $('sMax').value = D.settings.max; $('sPos').value = D.settings.position; $('sStart').checked = D.settings.startup; $('sHover').checked = D.settings.hover; if (![...$('sLock').options].some(o => +o.value === +D.settings.vaultLock)) $('sLock').add(new Option(D.settings.vaultLock + ' minutes', D.settings.vaultLock)); $('sLock').value = D.settings.vaultLock;
  $('settings').hidden = false;
};
$('sMax').onchange = () => api.send('settings', { max: $('sMax').value });
$('sPos').onchange = () => api.send('settings', { position: $('sPos').value });
$('sHover').onchange = () => api.send('settings', { hover: $('sHover').checked });
$('sLock').onchange = () => api.send('settings', { vaultLock: $('sLock').value });
$('sStart').onchange = () => api.send('settings', { startup: $('sStart').checked });
$('sClear').onclick = () => { if (confirm('Clear all unpinned clipboard history?')) api.send('clear'); };
// ---------- updates ----------
let U = {};
function drawUpdate(u) {
  U = u;
  const t = { dev: 'updates run in the installed app', checking: 'checking…', latest: 'up to date',
    downloading: `downloading v${u.next}… ${u.percent || 0}%`, ready: `v${u.next} ready to install`, error: 'update check failed' }[u.state];
  $('uText').textContent = `Version ${u.version}` + (t ? ` · ${t}` : '');
  $('uText').title = u.message || '';
  $('uBtn').textContent = u.state === 'ready' ? 'Restart to update' : 'Check for updates';
  $('uBtn').disabled = ['dev', 'checking', 'downloading'].includes(u.state);
}
api.invoke('update-state').then(drawUpdate);
api.on('update', drawUpdate);
$('uBtn').onclick = () => api.send(U.state === 'ready' ? 'install-update' : 'check-update');
$('sDone').onclick = () => { stopRecording(); $('settings').hidden = true; };

addEventListener('keydown', e => {
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('q').focus(); $('q').select(); }
  if (e.key === 'Escape') {
    if (!$('vedit').hidden) closeEditor();
    else if (!$('vchange').hidden) closeChange();
    else if (!$('settings').hidden) $('settings').hidden = true;
    else api.send('hide');
  }
  if (view === 'search' && found.length) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
      document.querySelectorAll('.res').forEach((r, i) => r.classList.toggle('sel', i === sel));
      document.querySelector('.res.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (e.key === 'Enter') api.send('open', found[sel]);
  }
});

// ---------- fast search ----------
let found = [], sel = 0, findSeq = 0, info = null;
async function runSearch() {
  const my = ++findSeq, t = performance.now();
  const r = await api.invoke('find', $('q').value.trim());
  if (my !== findSeq) return; // a newer keystroke already went out
  found = r.results; sel = 0; info = { ...r, ms: Math.round(performance.now() - t) };
  drawSearch();
}
function drawSearch() {
  const q = $('q').value.trim();
  const nApps = found.filter(f => f.kind === 'app').length, nFiles = found.length - nApps;
  const status = !info ? 'Loading…' : q ? `${nApps} apps · ${nFiles} files · ${info.ms} ms`
    : `${info.apps} apps · ${info.files.toLocaleString()} files indexed${info.ready ? '' : ' (indexing…)'}`;
  const row = (it, i) => `
    <div class="card res${i === sel ? ' sel' : ''}" data-i="${i}" title="${esc(it.path || it.name)}">
      <span class="ico" data-i="${i}" data-name="${esc(it.name)}"></span>
      <div class="meta"><div class="ell">${esc(it.name)}</div><div class="sub ell">${it.kind === 'app' ? 'Application' : esc(it.path)}</div></div>
    </div>`;
  // found is already apps-first, so section order matches keyboard order
  let html = `<div class="status">${status}</div>`;
  if (nApps) html += `<div class="sect">${ico('all')}Applications</div>` + found.slice(0, nApps).map((it, i) => row(it, i)).join('');
  if (nFiles) html += `<div class="sect">${ico('file')}Files</div>` + found.slice(nApps).map((it, i) => row(it, i + nApps)).join('');
  $('list').innerHTML = html;
  $('list').querySelectorAll('.res .ico').forEach(el => {
    const it = found[el.dataset.i];
    const letter = () => { el.textContent = (it.name.match(/[a-z0-9]/i) || ['?'])[0].toUpperCase(); el.classList.add('letter');
      el.style.background = `hsl(${[...it.name].reduce((h, c) => h * 31 + c.charCodeAt(0) >>> 0, 7) % 360} 55% 42%)`; };
    if (!it.icon && !it.shell) return letter();
    api.invoke('icon', { icon: it.icon || '', shell: it.shell || '' }).then(u => { if (u) el.innerHTML = `<img src="${u}">`; else letter(); });
  });
}

// ---------- drag & drop into the panel ----------
addEventListener('dragover', e => { e.preventDefault(); $('panel').classList.add('drop'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('panel').classList.remove('drop'); });
addEventListener('drop', e => {
  e.preventDefault();
  if (view === 'vault') return $('panel').classList.remove('drop');
  $('panel').classList.remove('drop');
  const dt = e.dataTransfer;
  const files = [...dt.files].map(f => api.pathOf(f)).filter(Boolean);
  const imgUrl = (dt.getData('text/html').match(/<img[^>]+src="([^"]+)"/i) || [])[1] || '';
  const text = dt.getData('text/plain') || (dt.getData('text/uri-list').split('\n').find(l => l && !l.startsWith('#')) || '');
  if (!files.length && !imgUrl && !text.trim()) return;
  api.send('drop', { files, text, imgUrl: imgUrl.replace(/&amp;/g, '&'), toShots: view === 'shot' });
  if (view === 'search') setView('clip');
  toast('Added');
});

function toast(msg, ms = 900) {
  $('toast').textContent = msg; $('toast').classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => $('toast').classList.remove('show'), ms);
}

function card(it, list) {
  const pin = it.pinned ? `<span class="pin">${ico('pin')}</span>` : '';
  const more = `<button class="more" data-more>${ico('more')}</button>`;
  let inner;
  if (it.kind === 'image') inner = `<img src="${fileUrl(it.img)}" loading="lazy"><span class="badge">${ico('image')}</span>`;
  else if (it.kind === 'text') inner = `<div class="body">${esc(it.text)}</div>`;
  else if (it.kind === 'link') inner = `${ico('link')}<div class="ell">${esc(it.text.trim())}</div>`;
  else inner = `${ico('text')}<div style="min-width:0"><div class="ell">${esc(it.name)}</div><div class="sub">${fmtSize(it.size)}</div></div>`;
  return `<div class="card ${it.kind}" data-id="${it.id}" data-list="${list}" title="Click to copy">${inner}${pin}${more}</div>`;
}

function render() {
  if (!D) return;
  document.body.className = D.settings.position;
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.f === filter));
  const shots = view === 'shot', search = view === 'search';
  $('chips').style.display = view === 'clip' ? '' : 'none';
  $('q').disabled = view === 'vault' && VS.status !== 'unlocked';
  if (view === 'vault') {
    $('title').innerHTML = ico('vault') + 'Passwords';
    $('q').placeholder = 'Search passwords...';
    return drawVault();
  }
  $('title').innerHTML = ico(search ? 'search' : shots ? 'shot' : 'clip') + (search ? 'Search' : shots ? 'Screenshots' : 'Clipboard');
  $('q').placeholder = search ? 'Search apps & files...' : shots ? 'Search screenshots...' : 'Search clipboard...';
  if (search) return drawSearch();

  const list = shots ? 'shots' : 'clips';
  const q = $('q').value.trim().toLowerCase();
  let items = D[list].filter(it =>
    (shots || filter === 'all' || (filter === 'pinned' ? it.pinned : it.kind === filter)) &&
    (!q || (it.text || it.name || '').toLowerCase().includes(q)));
  items = [...items.filter(i => i.pinned), ...items.filter(i => !i.pinned)];

  let html = items.map(it => card(it, list)).join('');
  if (shots) html = `<button class="dash" id="newShot">${ico('plus')}New Screenshot</button>` + html;
  else if (filter === 'pinned') html += `<button class="dash" id="pinMore">${ico('plus')}Pin More Items</button>`;
  if (!items.length) html += `<div class="empty">${shots ? 'Select an area of the screen to capture it.' : q ? 'No matches.' : 'Nothing here yet. Copy something!'}</div>`;
  $('list').innerHTML = html;
}

$('list').onclick = e => {
  if (view === 'vault') return vaultClick(e);
  const r = e.target.closest('.res');
  if (r) return api.send('open', found[r.dataset.i]);
  if (e.target.closest('#newShot')) return api.send('capture');
  if (e.target.closest('#pinMore')) { filter = 'all'; toast('Use ⋮ → Pin on any item'); return render(); }
  const c = e.target.closest('.card');
  if (!c) return;
  const ref = { id: c.dataset.id, list: c.dataset.list };
  if (e.target.closest('[data-more]')) return api.send('menu', ref);
  api.send('copy', ref); toast('Copied');
};
$('list').oncontextmenu = e => {
  if (view === 'vault') return;
  const r = e.target.closest('.res');
  if (r) return found[r.dataset.i].path && api.send('reveal', found[r.dataset.i].path);
  const c = e.target.closest('.card'); if (c) api.send('menu', { id: c.dataset.id, list: c.dataset.list }); };
// mouse wheel scrolls the horizontal strip in top mode
$('list').onwheel = e => { if (document.body.className === 'top' && !e.shiftKey) { $('list').scrollLeft += e.deltaY; e.preventDefault(); } };

// ---------- password vault ----------
// The renderer never sees the key, and only sees a password while its editor is open.
let VS = { status: null, items: [] }, vEditId = null;
const hue = n => [...n].reduce((h, c) => h * 31 + c.charCodeAt(0) >>> 0, 7) % 360;
async function vCall(ch, arg) {
  const r = await api.invoke(ch, arg);
  if (r && r.error) {
    if (/locked/i.test(r.error)) { VS = { status: 'locked', items: [] }; drawVault(); }
    throw new Error(r.error);
  }
  return r;
}
async function vaultRefresh() {
  const s = await api.invoke('vault-status');
  VS = { status: s.status, clear: s.clear, min: s.minMaster, items: s.status === 'unlocked' ? (await vCall('vault-list')).items : [] };
  render();
}
const SITE_ICONS = new Map(); // url -> data: URL ('' = none, null = loading)
function siteIco(it, label) {
  const src = it.url && SITE_ICONS.get(it.url);
  if (src) return `<span class="ico site"><img src="${esc(src)}" alt=""></span>`;
  if (it.url && !SITE_ICONS.has(it.url)) {
    SITE_ICONS.set(it.url, null);
    api.invoke('vault-icon', { url: it.url }).then(r => { SITE_ICONS.set(it.url, (r && r.src) || ''); if (r && r.src) drawVault(); }, () => SITE_ICONS.delete(it.url));
  }
  return `<span class="ico" style="background:hsl(${hue(label)} 55% 42%)">${esc((label.match(/[a-z0-9]/i) || ['?'])[0].toUpperCase())}</span>`;
}
function drawVault() {
  if (view !== 'vault') return;
  const L = $('list'), s = VS.status;
  $('q').disabled = s !== 'unlocked';
  if (!s) { L.innerHTML = '<div class="status">Loading…</div>'; return; }
  if (s === 'none') {
    L.innerHTML = `<form class="vform" id="vSetup"><div class="vhead">${ico('lock')}<b>Create your password vault</b></div>
      <p class="hint">Choose a master password. It encrypts everything with AES-256 and is the only way in. It can't be reset or recovered, so don't lose it.</p>
      <input type="password" id="vp1" placeholder="Master password (${VS.min || 10}+ characters)" autocomplete="new-password">
      <input type="password" id="vp2" placeholder="Confirm master password" autocomplete="new-password">
      <div class="err" id="vErr"></div><button class="btn primary" type="submit">Create vault</button></form>`;
  } else if (s === 'locked') {
    L.innerHTML = `<form class="vform" id="vUnlock"><div class="vhead">${ico('lock')}<b>Passwords are locked</b></div>
      <input type="password" id="vp1" placeholder="Master password" autocomplete="current-password">
      <div class="err" id="vErr"></div><button class="btn primary" type="submit">Unlock</button></form>`;
  } else {
    const q = $('q').value.trim().toLowerCase();
    const name = it => it.title || it.url || '?';
    // quick access shows logins; cards, notes, identities and the trash live in the vault window
    const items = VS.items.filter(it => !it.deletedAt && it.type === 'login').filter(it => !q || [it.title, it.username, it.url].some(v => (v || '').toLowerCase().includes(q)))
      .sort((a, b) => (!!b.favorite - !!a.favorite) || name(a).localeCompare(name(b)));
    L.innerHTML = `<div class="vbar"><button class="dash" id="vNew">${ico('plus')}New login</button>
        <button class="ib" id="vFull" title="Open the full vault (all items, cards, notes, trash)">${ico('all')}</button>
        <button class="ib" id="vLock" title="Lock now">${ico('lock')}</button></div>`
      + items.map(it => `<div class="card vrow" data-id="${it.id}" title="Click to view or edit">
          ${siteIco(it, name(it))}
          <div class="meta"><div class="ell">${esc(name(it))}${it.favorite ? ` <span class="star">${ico('star')}</span>` : ''}</div>
            <div class="sub ell">${esc(it.username || '—')}</div></div>
          <div class="vact">
            ${it.username ? `<button class="ib" data-copy="username" title="Copy username">${ico('user')}</button>` : ''}
            ${it.hasPassword ? `<button class="ib" data-copy="password" title="Copy password">${ico('vault')}</button>` : ''}
            ${it.url ? `<button class="ib" data-open title="Open website">${ico('link')}</button>` : ''}
          </div></div>`).join('')
      + (items.length ? '' : `<div class="empty">${q ? 'No matches.' : 'No passwords yet. Add your first login.'}</div>`)
      + '<button class="vlink" id="vChange">Change master password</button>';
  }
  if (s !== 'unlocked') setTimeout(() => $('vp1')?.focus(), 30);
}
$('list').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector('button[type=submit]'), label = btn.textContent;
  $('vErr').textContent = '';
  btn.disabled = true; btn.textContent = f.id === 'vSetup' ? 'Creating…' : 'Unlocking…';
  try {
    if (f.id === 'vSetup' && $('vp1').value !== $('vp2').value) throw new Error("The passwords don't match.");
    VS = { ...VS, status: 'unlocked', items: (await vCall(f.id === 'vSetup' ? 'vault-create' : 'vault-unlock', { password: $('vp1').value })).items };
    drawVault();
  } catch (x) { $('vErr').textContent = x.message; btn.disabled = false; btn.textContent = label; $('vp1').select(); }
});
async function vaultClick(e) {
  const t = e.target;
  try {
    if (t.closest('#vNew')) return await openEditor();
    if (t.closest('#vLock')) return await vCall('vault-lock');
    if (t.closest('#vFull')) return api.send('vault-window');
    if (t.closest('#vChange')) return openChange();
    const row = t.closest('.vrow');
    if (!row) return;
    const id = row.dataset.id, c = t.closest('[data-copy]');
    if (c) {
      await vCall('vault-copy', { id, field: c.dataset.copy });
      return toast(c.dataset.copy === 'password' ? `Password copied · clears in ${VS.clear || 30}s` : 'Username copied', 1600);
    }
    if (t.closest('[data-open]')) return await vCall('vault-open', { id });
    await openEditor(id);
  } catch (x) { toast(x.message, 2500); }
}
async function genPass() {
  $('vePass').value = (await vCall('vault-generate', { length: +$('veLen').value, symbols: $('veSym').checked })).password;
}
async function openEditor(id) {
  vEditId = id || null;
  const it = id ? (await vCall('vault-get', { id })).item : { title: '', username: '', password: '', url: '', notes: '', favorite: false };
  $('veTitle').textContent = id ? 'Edit login' : 'New login';
  $('veName').value = it.title; $('veUser').value = it.username; $('vePass').value = it.password;
  $('veUrl').value = it.url; $('veNotes').value = it.notes; $('veFav').checked = it.favorite;
  $('vePass').type = 'password'; $('veErr').textContent = '';
  $('veDel').style.visibility = id ? '' : 'hidden';
  if (!id) await genPass();
  $('vedit').hidden = false;
  $('veName').focus();
}
function closeEditor() {
  $('vedit').hidden = true; vEditId = null;
  for (const f of ['veName', 'veUser', 'vePass', 'veUrl', 'veNotes']) $(f).value = '';
}
$('veEye').innerHTML = ico('eye'); $('veGen').innerHTML = ico('regen');
$('veEye').onclick = () => { $('vePass').type = $('vePass').type === 'password' ? 'text' : 'password'; };
$('veGen').onclick = () => genPass().catch(x => { $('veErr').textContent = x.message; });
$('veLen').oninput = () => { $('veLenV').textContent = $('veLen').value; };
$('veLen').onchange = $('veSym').onchange = $('veGen').onclick;
$('veCancel').onclick = closeEditor;
$('veSave').onclick = async () => {
  try {
    VS.items = (await vCall('vault-save', { item: { id: vEditId, title: $('veName').value, username: $('veUser').value,
      password: $('vePass').value, url: $('veUrl').value, notes: $('veNotes').value, favorite: $('veFav').checked } })).items;
    closeEditor(); drawVault(); toast('Saved');
  } catch (x) { $('veErr').textContent = x.message; }
};
$('veDel').onclick = async () => {
  if (!confirm('Move this login to the trash? You can restore it from the full vault for 30 days.')) return;
  try { VS.items = (await vCall('vault-delete', { id: vEditId })).items; closeEditor(); drawVault(); toast('Moved to trash', 1400); }
  catch (x) { $('veErr').textContent = x.message; }
};
function openChange() {
  for (const f of ['vcCur', 'vcNew', 'vcNew2']) $(f).value = '';
  $('vcErr').textContent = ''; $('vchange').hidden = false; $('vcCur').focus();
}
function closeChange() { $('vchange').hidden = true; for (const f of ['vcCur', 'vcNew', 'vcNew2']) $(f).value = ''; }
$('vcCancel').onclick = closeChange;
$('vcSave').onclick = async () => {
  $('vcSave').disabled = true;
  try {
    if ($('vcNew').value !== $('vcNew2').value) throw new Error("The new passwords don't match.");
    await vCall('vault-change', { current: $('vcCur').value, next: $('vcNew').value });
    closeChange(); toast('Master password changed', 1800);
  } catch (x) { $('vcErr').textContent = x.message; } finally { $('vcSave').disabled = false; }
};
api.on('vault-locked', () => { VS = { status: 'locked', items: [] }; closeEditor(); closeChange(); drawVault(); });

// ---------- keyboard shortcuts (rules in hotkeys.js, registration in main.js) ----------
let HK = { keys: {}, taken: [] }, recording = null;
const NAV_KEY = { clip: 'clip', shot: 'shot', search: 'search', vault: 'vault' };
const NAV_LABEL = { clip: 'Clipboard', shot: 'Screenshots (shortcut captures)', search: 'Search apps & files', vault: 'Passwords (shortcut opens the vault)' };
async function loadHotkeys() { HK = await api.invoke('hotkeys-get'); drawHotkeys(); }
function drawHotkeys(err) {
  const k = HK.keys;
  $('hkList').innerHTML = Hotkeys.ACTIONS.map(a => `<div class="hk"><span>${esc(a.label)}</span>
      <button class="hkb${k[a.id] ? '' : ' off'}${HK.taken.includes(a.id) ? ' bad' : ''}${recording === a.id ? ' rec' : ''}" data-hk="${a.id}"
        title="Click, then press the new keys. Esc cancels, Backspace turns it off.">${recording === a.id ? 'Press keys…' : esc(Hotkeys.display(k[a.id]))}</button></div>`).join('')
    + `<div class="hk"><span>Fill login in browser</span><button class="hkb" id="hkExt" title="Set in your browser. Click to copy the address of its shortcut settings.">Ctrl + Shift + L</button></div>`;
  const e = $('hkErr');
  e.className = err ? 'e' : '';
  e.textContent = err || (recording ? 'Esc cancels · Backspace turns it off' : HK.taken.length ? 'Red = used by another program. Pick another.' : 'Click a shortcut to change it.');
  document.querySelectorAll('.nav').forEach(b => {
    const key = k[NAV_KEY[b.dataset.view]];
    b.title = NAV_LABEL[b.dataset.view] + (key ? ` (${Hotkeys.display(key)})` : '');
  });
}
async function startRecording(id) {
  recording = id;
  await api.invoke('hotkeys-pause', { on: true }); // so the current shortcuts don't fire while you press new ones
  drawHotkeys();
}
async function stopRecording() {
  if (!recording) return;
  recording = null;
  HK = await api.invoke('hotkeys-pause', { on: false });
  drawHotkeys();
}
async function saveHotkey(id, accel) {
  recording = null;
  const r = await api.invoke('hotkeys-set', { id, accel });
  if (r.keys) HK = r;
  drawHotkeys(r.error);
  if (!r.error) toast(accel ? 'Shortcut saved' : 'Shortcut turned off', 1200);
}
$('hkList').addEventListener('click', e => {
  if (e.target.closest('#hkExt')) {
    // Pages can't write the clipboard (all page permissions are denied), so the main process copies this fixed address.
    return api.invoke('hotkeys-ext-page').then(r => drawHotkeys(`Copied ${r.address}. Paste it into your browser's address bar to change the autofill shortcut.`));
  }
  const b = e.target.closest('[data-hk]');
  if (b) recording === b.dataset.hk ? stopRecording() : startRecording(b.dataset.hk);
});
$('hkReset').onclick = async () => { recording = null; HK = await api.invoke('hotkeys-reset'); drawHotkeys(); toast('Shortcuts reset', 1200); };
// Capture phase: while recording, keys go to the recorder only (not to Esc-closes-panel etc).
addEventListener('keydown', e => {
  if (!recording) return;
  e.preventDefault(); e.stopPropagation();
  const plain = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
  if (plain && e.key === 'Escape') return stopRecording();
  if (plain && (e.key === 'Backspace' || e.key === 'Delete')) return saveHotkey(recording, '');
  const accel = Hotkeys.fromEvent(e);
  if (accel) saveHotkey(recording, accel); // null while only modifiers are held
}, true);
api.on('hiding', () => { if (recording) stopRecording(); });
loadHotkeys();

api.invoke('state').then(d => { D = d; render(); });
api.on('data', d => { D = d; render(); });
api.on('shown', ({ view: v, focus }) => {
  if (v && v !== view) { view = v; $('q').value = ''; }
  render();
  if (view === 'search') runSearch();
  if (view === 'vault') vaultRefresh();
  const p = $('panel');
  p.classList.remove('instant');
  requestAnimationFrame(() => p.classList.remove('out'));
  if (focus) setTimeout(() => { $('q').focus(); $('q').select(); }, 30);
});
api.on('hiding', () => $('panel').classList.add('out'));
