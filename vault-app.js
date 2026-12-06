// Vault window. Talks to vault-service.js through the allowlisted preload bridge.
// The key never comes here; item secrets only arrive for the one item being viewed/edited and are
// dropped from memory and the DOM on lock.
'use strict';
const { TYPES, strength } = window.VaultSchema; // ui-common.js: ICONS, ic, esc, hue, tile, applyIcons

// ---------- tiny helpers ----------
const $ = s => document.querySelector(s);
applyIcons();
const when = t => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);

// ---------- state ----------
let S = fresh();
function fresh() {
  return { status: null, items: [], folders: [], view: { kind: 'all' }, sort: localStorage.sort || 'title',
    selId: null, item: null, mode: 'view', reveal: new Set(), dirty: false, clear: 30, min: 10 };
}

// ---------- toasts ----------
function toast(msg, { error, action, ms = 2600 } = {}) {
  const t = document.createElement('div');
  t.className = 'toast' + (error ? ' err' : '');
  t.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button>${esc(action.label)}</button>` : '');
  if (action) t.querySelector('button').onclick = () => { action.run(); dismiss(); };
  $('#toasts').appendChild(t);
  const dismiss = () => { t.classList.add('out'); setTimeout(() => t.remove(), 220); };
  setTimeout(dismiss, action ? 6000 : ms);
}

// ---------- modals (one reusable shell) ----------
function modal(html, { onMount, onClose } = {}) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  const close = v => { bg.remove(); onClose && onClose(v); };
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  bg.close = close;
  $('#modals').appendChild(bg);
  onMount && onMount(bg.firstElementChild, close);
  const first = bg.querySelector('input, select, textarea, button.primary');
  if (first) setTimeout(() => first.focus(), 20);
  return bg;
}
const topModal = () => $('#modals').lastElementChild;
const closeAllModals = () => { while (topModal()) topModal().close(); };

function confirmBox(title, text, { ok = 'Confirm', danger } = {}) {
  return new Promise(res => modal(`<h3>${esc(title)}</h3><p class="muted" style="margin:0">${esc(text)}</p>
    <div class="foot"><button class="btn ghost" data-x>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button></div>`, {
    onMount: (m, close) => { m.querySelector('[data-x]').onclick = () => close(false); m.querySelector('[data-ok]').onclick = () => close(true); setTimeout(() => m.querySelector('[data-ok]').focus(), 30); },
    onClose: v => res(!!v),
  }));
}

function reauthBox() {
  return new Promise(res => modal(`<h3>Confirm it's you</h3><p class="muted" style="margin:0">Enter your master password to continue.</p>
    <form class="ed"><input type="password" class="field" id="raPw" placeholder="Master password" autocomplete="current-password">
    <div class="err" id="raErr"></div>
    <div class="foot"><button type="button" class="btn ghost" data-x>Cancel</button><button class="btn primary">Confirm</button></div></form>`, {
    onMount: (m, close) => {
      m.querySelector('[data-x]').onclick = () => close(false);
      m.querySelector('form').onsubmit = async e => {
        e.preventDefault();
        const r = await api.invoke('vault-reauth', { password: m.querySelector('#raPw').value });
        if (r.error) { m.querySelector('#raErr').textContent = r.error; m.querySelector('#raPw').select(); } else close(true);
      };
    },
    onClose: v => res(!!v),
  }));
}

// ---------- service calls ----------
async function call(ch, arg, retried) {
  const r = await api.invoke(ch, arg);
  if (r && r.error) {
    if (r.reauth && !retried) { if (await reauthBox()) return call(ch, arg, true); throw new Error('Cancelled.'); }
    if (/Vault is locked/.test(r.error)) { onLocked(); }
    throw new Error(r.error);
  }
  if (r && r.items) { S.items = r.items; S.folders = r.folders || S.folders; }
  return r;
}
const run = fn => (...a) => Promise.resolve(fn(...a)).catch(e => { if (e.message !== 'Cancelled.') toast(e.message, { error: true }); });

// ---------- lock screen ----------
function showLock(status) {
  S.status = status;
  $('#app').hidden = true; $('#tbLock').hidden = true; $('#lockscreen').hidden = false;
  const setup = status === 'none';
  $('#lockTitle').textContent = setup ? 'Create your vault' : 'Unlock your vault';
  $('#lockText').textContent = setup ? 'Pick a strong master password. It encrypts your vault with AES-256.' : 'Enter your master password.';
  $('#lp2').hidden = $('#lpStrength').hidden = !setup;
  $('#lp1').placeholder = setup ? `Master password (${S.min}+ characters)` : 'Master password';
  $('#lp1').autocomplete = setup ? 'new-password' : 'current-password';
  $('#lockBtn').textContent = setup ? 'Create vault' : 'Unlock';
  $('#lockRestore').hidden = $('#lockDrive').hidden = !setup;
  $('#lockFine').textContent = setup ? "There's no reset: if you forget it, nobody (including us) can recover your data." : '';
  $('#lp1').value = $('#lp2').value = ''; $('#lockErr').textContent = '';
  meter($('#lpStrength'), '');
  setTimeout(() => $('#lp1').focus(), 30);
}
function meter(el, pw) {
  const s = strength(pw);
  el.dataset.s = pw ? s.score : '';
  el.querySelector('span').textContent = pw ? s.label : '';
}
$('#lockRestore').onclick = run(async () => {
  const r = await call('vault-backup-install');
  if (r.cancelled) return;
  showLock('locked');
  $('#lockText').textContent = 'Backup restored. Unlock it with the master password it was made with.';
});
$('#lockDrive').onclick = run(async () => {
  $('#lockDrive').disabled = true; $('#lockDrive').textContent = 'Waiting for Google sign-in in your browser…';
  try {
    const r = await call('vault-drive-restore');
    showLock('locked');
    $('#lockText').textContent = `Passwords from ${r.account} are here. Unlock with your master password; they'll stay in sync.`;
  } finally { $('#lockDrive').disabled = false; $('#lockDrive').textContent = 'Get my passwords from Google Drive'; }
});
$('#lp1').addEventListener('input', () => { if (S.status === 'none') meter($('#lpStrength'), $('#lp1').value); });
$('#lockForm').onsubmit = async e => {
  e.preventDefault();
  const setup = S.status === 'none', btn = $('#lockBtn');
  $('#lockErr').textContent = '';
  try {
    if (setup && $('#lp1').value !== $('#lp2').value) throw new Error("The passwords don't match.");
    btn.disabled = true; btn.textContent = setup ? 'Creating…' : 'Unlocking…';
    await call(setup ? 'vault-create' : 'vault-unlock', { password: $('#lp1').value });
    $('#lp1').value = $('#lp2').value = '';
    enterApp();
  } catch (x) {
    $('#lockErr').textContent = x.message; $('#lp1').select();
  } finally { btn.disabled = false; btn.textContent = setup ? 'Create vault' : 'Unlock'; }
};

function enterApp() {
  S.status = 'unlocked';
  $('#lockscreen').hidden = true; $('#app').hidden = false; $('#tbLock').hidden = false;
  $('#sort').value = S.sort;
  renderAll();
  $('#q').focus();
}
function onLocked() {
  if (S.status === 'locked') return;
  clearInterval(totpTimer);
  closeAllModals();
  const keep = { clear: S.clear, min: S.min, sort: S.sort };
  S = { ...fresh(), ...keep };          // drop every item and secret from memory
  $('#detail').innerHTML = ''; $('#items').innerHTML = ''; $('#q').value = '';
  showLock('locked');
}
api.on('vault-locked', onLocked);
// Another device's changes arrived through Google Drive sync.
api.on('vault-changed', run(async () => {
  if (S.status !== 'unlocked') return;
  await call('vault-list');
  renderAll();
  if (S.mode === 'view' && S.selId) await select(S.selId, { keepMode: true });
}));
let syncWarned = false;
api.on('vault-sync', st => {
  if (S.status !== 'unlocked' || !st.needPassword || syncWarned) return;
  syncWarned = true; // once per session; Settings shows it too
  toast('Google Drive sync needs your master password from the other device.', { action: { label: 'Enter it', run: () => syncPasswordBox() } });
});
$('#tbLock').onclick = run(() => call('vault-lock'));

// ---------- filtering ----------
const VIEWS = [
  { kind: 'all', label: 'All items', icon: 'grid' },
  { kind: 'fav', label: 'Favorites', icon: 'star' },
  { kind: 'recent', label: 'Recently used', icon: 'clock' },
];
const sameView = (a, b) => a.kind === b.kind && a.value === b.value;
function inView(it, v) {
  if (v.kind === 'trash') return !!it.deletedAt;
  if (it.deletedAt) return false;
  return v.kind === 'all' || (v.kind === 'fav' && it.favorite) || (v.kind === 'recent' && it.lastUsed > 0)
    || (v.kind === 'type' && it.type === v.value) || (v.kind === 'folder' && it.folderId === v.value)
    || (v.kind === 'tag' && it.tags.includes(v.value));
}
function visible() {
  const terms = $('#q').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let list = S.items.filter(it => (terms.length ? !it.deletedAt || S.view.kind === 'trash' : inView(it, S.view)) && terms.every(t => it.search.includes(t)));
  if (terms.length && S.view.kind === 'trash') list = list.filter(it => it.deletedAt);
  const by = S.view.kind === 'recent' ? 'used' : S.sort;
  const cmp = { title: (a, b) => a.title.localeCompare(b.title), updated: (a, b) => b.updated - a.updated, used: (a, b) => b.lastUsed - a.lastUsed }[by];
  list.sort(terms.length ? (a, b) => (b.title.toLowerCase().startsWith(terms[0]) - a.title.toLowerCase().startsWith(terms[0])) || cmp(a, b) : cmp);
  return S.view.kind === 'recent' && !terms.length ? list.slice(0, 25) : list;
}
function viewTitle() {
  if ($('#q').value.trim()) return 'Search results';
  const v = S.view;
  if (v.kind === 'type') return TYPES[v.value].plural;
  if (v.kind === 'folder') return (S.folders.find(f => f.id === v.value) || {}).name || 'Folder';
  if (v.kind === 'tag') return '#' + v.value;
  if (v.kind === 'trash') return 'Trash';
  return VIEWS.find(x => x.kind === v.kind).label;
}

// ---------- sidebar ----------
function renderSidebar() {
  const live = S.items.filter(it => !it.deletedAt);
  const count = v => S.items.filter(it => inView(it, v)).length;
  const nav = (v, label, icon, extra = '') => {
    const n = v.kind === 'recent' ? '' : count(v);
    return `<button class="nav${sameView(v, S.view) ? ' on' : ''}" data-v='${esc(JSON.stringify(v))}' title="${esc(label)}">
      ${icon}<span class="lbl">${esc(label)}</span><span class="count${extra ? ' has-acts' : ''}">${n || ''}</span>${extra}</button>`;
  };
  const tags = [...new Set(live.flatMap(it => it.tags))].sort();
  $('#sidebar').innerHTML =
    VIEWS.map(v => nav({ kind: v.kind }, v.label, ic(v.icon))).join('')
    + `<div class="nav-h"><span>Categories</span></div>`
    + Object.entries(TYPES).map(([k, t]) => nav({ kind: 'type', value: k }, t.plural, ic(t.icon))).join('')
    + `<div class="nav-h"><span>Folders</span><button class="ibtn" id="addFolder" title="New folder">${ic('plus')}</button></div>`
    + S.folders.slice().sort((a, b) => a.name.localeCompare(b.name)).map(f => nav({ kind: 'folder', value: f.id }, f.name, ic('folder'),
      `<span class="acts"><span class="ibtn" data-fedit="${esc(f.id)}" title="Rename">${ic('edit')}</span><span class="ibtn" data-fdel="${esc(f.id)}" title="Delete folder">${ic('trash')}</span></span>`)).join('')
    + (S.folders.length ? '' : `<div class="nav muted" style="cursor:default;font-size:12.5px">No folders yet</div>`)
    + (tags.length ? `<div class="nav-h"><span>Tags</span></div>` + tags.map(t => nav({ kind: 'tag', value: t }, t, ic('tag'))).join('') : '')
    + `<div class="side-foot">${nav({ kind: 'trash' }, 'Trash', ic('trash'))}</div>`;
}
$('#sidebar').addEventListener('click', run(async e => {
  if (e.target.closest('#addFolder')) return folderBox();
  const fe = e.target.closest('[data-fedit]'), fd = e.target.closest('[data-fdel]');
  if (fe) return folderBox(S.folders.find(f => f.id === fe.dataset.fedit));
  if (fd) {
    const f = S.folders.find(x => x.id === fd.dataset.fdel);
    if (!(await confirmBox(`Delete “${f.name}”?`, 'The items inside stay in your vault; they just leave this folder.', { ok: 'Delete folder', danger: true }))) return;
    await call('vault-folder-delete', { id: f.id });
    if (S.view.kind === 'folder' && S.view.value === f.id) S.view = { kind: 'all' };
    return renderAll();
  }
  const b = e.target.closest('.nav[data-v]');
  if (!b || !(await leaveEditor())) return;
  S.view = JSON.parse(b.dataset.v);
  $('#q').value = '';
  renderAll();
}));

function folderBox(folder) {
  return new Promise(res => modal(`<h3>${folder ? 'Rename folder' : 'New folder'}</h3>
    <form class="ed"><input class="field" id="fName" maxlength="100" placeholder="Folder name" value="${esc(folder ? folder.name : '')}">
    <div class="err" id="fErr"></div>
    <div class="foot"><button type="button" class="btn ghost" data-x>Cancel</button><button class="btn primary">${folder ? 'Rename' : 'Create'}</button></div></form>`, {
    onMount: (m, close) => {
      m.querySelector('[data-x]').onclick = () => close();
      m.querySelector('form').onsubmit = async e => {
        e.preventDefault();
        try {
          const before = new Set(S.folders.map(f => f.id));
          await call('vault-folder-save', { id: folder && folder.id, name: m.querySelector('#fName').value });
          close((S.folders.find(f => !before.has(f.id)) || folder || {}).id);
          renderSidebar();
        } catch (x) { m.querySelector('#fErr').textContent = x.message; }
      };
    },
    onClose: res,
  }));
}

// ---------- list ----------
function renderList() {
  const order = Object.keys(TYPES);
  const grouped = S.view.kind !== 'type' && S.view.kind !== 'recent';
  const list = grouped ? visible().sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type)) : visible(); // stable: keeps the chosen sort inside each section
  const head = (it, i) => grouped && (i === 0 || list[i - 1].type !== it.type)
    ? `<div class="sect">${esc(TYPES[it.type].plural)}<span>${list.filter(x => x.type === it.type).length}</span></div>` : '';
  $('#listTitle').textContent = `${viewTitle()} · ${list.length}`;
  const trash = S.view.kind === 'trash' && !$('#q').value.trim();
  $('#items').innerHTML = (trash && list.length ? `<div style="padding:2px 4px 8px"><button class="btn danger" id="emptyTrash" style="width:100%">${ic('trash')}Empty trash</button></div>` : '')
    + (list.length ? list.map((it, i) => `${head(it, i)}<div class="row${it.id === S.selId ? ' sel' : ''}" role="option" data-id="${esc(it.id)}" aria-selected="${it.id === S.selId}">
      ${tile(it)}<div class="meta"><div class="t">${esc(it.title)}</div><div class="s">${esc(it.subtitle || TYPES[it.type].label)}</div></div>
      ${it.favorite ? `<span class="fav">${ic('star')}</span>` : ''}</div>`).join('') : emptyList());
  return list;
}
function emptyList() {
  if ($('#q').value.trim()) return `<div class="empty"><span class="big-ic">${ic('search')}</span><b>No matches</b>Try a different word, or search a username or website.</div>`;
  const msg = {
    trash: ['trash', 'Trash is empty', 'Deleted items stay here for 30 days.'],
    fav: ['star', 'No favorites yet', 'Star an item to keep it at hand.'],
    recent: ['clock', 'Nothing used yet', 'Items you copy from or open show up here.'],
  }[S.view.kind] || ['shield', S.items.some(i => !i.deletedAt) ? 'Nothing here' : 'Your vault is empty', 'Add a login, card, note or identity.'];
  return `<div class="empty"><span class="big-ic">${ic(msg[0])}</span><b>${msg[1]}</b>${msg[2]}
    ${S.view.kind === 'trash' || S.view.kind === 'recent' ? '' : `<button class="btn primary" id="emptyNew">${ic('plus')}New item</button>`}</div>`;
}
$('#items').addEventListener('click', run(async e => {
  if (e.target.closest('#emptyNew')) return newItem();
  if (e.target.closest('#emptyTrash')) {
    if (!(await confirmBox('Empty the trash?', 'Everything in the trash is permanently deleted. This can’t be undone.', { ok: 'Empty trash', danger: true }))) return;
    await call('vault-empty-trash');
    toast('Trash emptied');
    return renderAll();
  }
  const r = e.target.closest('.row');
  if (r) await select(r.dataset.id);
}));

async function select(id, { keepMode } = {}) {
  if (id === S.selId && S.item && !keepMode) return;
  if (!(await leaveEditor())) return;
  S.selId = id; S.reveal = new Set(); S.mode = 'view';
  document.querySelectorAll('#items .row').forEach(r => { const on = r.dataset.id === id; r.classList.toggle('sel', on); r.setAttribute('aria-selected', on); });
  $('#items .row.sel')?.scrollIntoView({ block: 'nearest' });
  if (!id) { S.item = null; return renderDetail(); }
  const r = await call('vault-get', { id });
  if (S.selId !== id) return;  // user moved on while it loaded
  S.item = r.item;
  renderDetail();
}
function renderAll() {
  renderSidebar();
  const list = renderList();
  if (S.mode !== 'view') return;
  if (!list.some(it => it.id === S.selId)) return select(list[0] ? list[0].id : null);
  if (S.item) renderDetail();
}
$('#q').addEventListener('input', () => { const list = renderList(); if (!list.some(it => it.id === S.selId) && S.mode === 'view') select(list[0] ? list[0].id : null); });
$('#sort').onchange = () => { S.sort = localStorage.sort = $('#sort').value; renderList(); };

// ---------- detail (view) ----------
function fieldRow({ label, value, secret, url, copy, revealKey, extra = '' }) {
  const shown = !secret || S.reveal.has(revealKey);
  const val = !value ? '<span class="muted">—</span>' : secret && !shown ? '•'.repeat(Math.min(14, Math.max(8, value.length)))
    : url ? `<a data-open title="Open in browser">${esc(value)}</a>` : esc(value);
  return `<div class="f"><div class="lbl">${esc(label)}</div><div class="val${secret && !shown ? ' secret' : ''}${secret && shown ? ' mono' : ''}">${val}</div>
    <div class="acts">${secret && value ? `<button class="ibtn" data-reveal="${esc(revealKey)}" title="${shown ? 'Hide' : 'Reveal'}">${ic(shown ? 'eyeoff' : 'eye')}</button>` : ''}
      ${url && value ? `<button class="ibtn" data-open title="Open website (Ctrl+O)">${ic('ext')}</button>` : ''}
      ${value && copy ? `<button class="ibtn" ${copy} title="Copy">${ic('copy')}</button>` : ''}</div>${extra}</div>`;
}
function meterHtml(pw) {
  const s = strength(pw);
  return `<div class="strength" data-s="${s.score}"><div class="bars"><i></i><i></i><i></i><i></i></div><span>${s.label}</span></div>`;
}
function totpRow() {
  return `<div class="f"><div class="lbl">One-time code</div><div class="val totp"><span id="totpCode" class="mono">··· ···</span>
    <span class="ring" id="totpRing"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15"/><circle cx="18" cy="18" r="15" id="totpArc"/></svg><b id="totpSec"></b></span></div>
    <div class="acts"><button class="ibtn" data-copy="totp" title="Copy code">${ic('copy')}</button></div></div>`;
}
let totpTimer;
function startTotp() {
  clearInterval(totpTimer);
  const it = S.item;
  if (!it || !it.totp || S.mode !== 'view') return;
  const tick = async () => {
    const r = await api.invoke('vault-totp', { id: it.id });
    if (S.item !== it || !$('#totpCode')) return clearInterval(totpTimer);
    if (r.error) { $('#totpCode').textContent = 'Invalid key'; return clearInterval(totpTimer); }
    $('#totpCode').textContent = r.code.length === 6 ? r.code.slice(0, 3) + ' ' + r.code.slice(3) : r.code;
    $('#totpSec').textContent = r.remaining;
    $('#totpArc').style.strokeDashoffset = String(94.25 * (1 - r.remaining / r.period));
    $('#totpRing').classList.toggle('low', r.remaining <= 5);
  };
  tick(); totpTimer = setInterval(tick, 1000);
}
function renderDetail() {
  clearInterval(totpTimer);
  const d = $('#detail');
  if (S.mode !== 'view') return renderEditor();
  const it = S.item;
  if (!it) {
    d.innerHTML = `<div class="empty" style="margin-top:12vh"><span class="big-ic">${ic('shield')}</span><b>Select an item</b>Or press Ctrl+N to add one.</div>`;
    return;
  }
  const T = TYPES[it.type];
  const folder = S.folders.find(f => f.id === it.folderId);
  const fields = T.fields.filter(f => it[f.key]).map(f => f.kind === 'totp' ? totpRow() : fieldRow({ label: f.label, value: it[f.key], secret: f.kind === 'secret', url: f.kind === 'url',
    copy: `data-copy="${f.key}"`, revealKey: f.key, extra: f.key === 'password' ? meterHtml(it.password) : '' })).join('');
  const custom = it.custom.map(c => fieldRow({ label: c.label || 'Field', value: c.value, secret: c.secret, copy: `data-copy-custom="${esc(c.id)}"`, revealKey: 'c:' + c.id })).join('');
  const hist = it.history.map((h, i) => `<div class="hist"><div><div class="when">Changed ${esc(when(h.changedAt))}</div>
      <div class="${S.reveal.has('h:' + i) ? 'mono' : ''}">${S.reveal.has('h:' + i) ? esc(h.password) : '••••••••••'}</div></div>
      <div class="acts" style="display:flex"><button class="ibtn" data-reveal="h:${i}" title="Reveal">${ic(S.reveal.has('h:' + i) ? 'eyeoff' : 'eye')}</button>
      <button class="ibtn" data-copy-hist="${i}" title="Copy">${ic('copy')}</button></div></div>`).join('');
  d.innerHTML = `<div class="d-wrap">
    ${it.deletedAt ? `<div class="banner">${ic('trash')}In the trash since ${esc(when(it.deletedAt))}. Deleted permanently after 30 days.
      <button class="btn ghost" data-restore>${ic('restore')}Restore</button><button class="btn danger" data-purge>Delete forever</button></div>` : ''}
    <div class="d-head">${tile(it, true)}<div style="min-width:0"><h2>${esc(it.title || it.url || T.label)}</h2>
      <div class="sub"><span class="chip">${ic(T.icon)}${esc(T.label)}</span>${folder ? `<span class="chip">${ic('folder')}${esc(folder.name)}</span>` : ''}
      ${it.tags.map(t => `<span class="chip">${ic('tag')}${esc(t)}</span>`).join('')}</div></div>
      ${it.deletedAt ? '' : `<div class="d-tools">
        <button class="ibtn${it.favorite ? ' on' : ''}" data-fav title="${it.favorite ? 'Unfavorite' : 'Favorite'} (Ctrl+D)">${ic('star')}</button>
        <button class="btn ghost" data-edit title="Edit (Ctrl+E)">${ic('edit')}Edit</button>
        <button class="ibtn" data-trash title="Move to trash (Del)">${ic('trash')}</button></div>`}</div>
    ${fields || custom ? `<div class="card">${fields}${custom}</div>` : ''}
    ${it.notes ? `<div class="card"><div class="card-h">Notes</div><div class="notes">${esc(it.notes)}</div></div>` : ''}
    ${hist ? `<div class="card"><div class="card-h">${ic('history')} Password history</div>${hist}</div>` : ''}
    <div class="metaline"><span>Created ${esc(when(it.created))}</span><span>Edited ${esc(when(it.updated))}</span><span>Last used ${esc(when(it.lastUsed))}</span></div>
  </div>`;
  startTotp();
}
$('#detail').addEventListener('click', run(async e => {
  const t = e.target, it = S.item;
  if (!it || S.mode !== 'view') return;
  const rv = t.closest('[data-reveal]');
  if (rv) { const k = rv.dataset.reveal; S.reveal.has(k) ? S.reveal.delete(k) : S.reveal.add(k); return renderDetail(); }
  const c = t.closest('[data-copy]'), cc = t.closest('[data-copy-custom]'), ch = t.closest('[data-copy-hist]');
  if (c) return copyField(c.dataset.copy);
  if (cc) { await call('vault-copy', { id: it.id, customId: cc.dataset.copyCustom }); return toast(`Copied · clears in ${S.clear}s`); }
  if (ch) { await call('vault-copy', { id: it.id, historyIndex: +ch.dataset.copyHist }); return toast(`Old password copied · clears in ${S.clear}s`); }
  if (t.closest('[data-open]')) { await call('vault-open', { id: it.id }); return renderSidebar(); }
  if (t.closest('[data-fav]')) return toggleFav();
  if (t.closest('[data-edit]')) return editItem();
  if (t.closest('[data-trash]')) return trashItem();
  if (t.closest('[data-restore]')) { await call('vault-restore', { id: it.id }); toast('Restored'); S.item = (await call('vault-get', { id: it.id })).item; return renderAll(); }
  if (t.closest('[data-purge]')) return purgeItem();
}));

async function copyField(key) {
  const it = S.item;
  if (!it || !it[key]) return;
  await call('vault-copy', { id: it.id, field: key });
  const f = TYPES[it.type].fields.find(x => x.key === key);
  toast(f.kind === 'secret' || f.kind === 'totp' ? `${f.label} copied · clears in ${S.clear}s` : `${f.label} copied`);
  renderSidebar();
}
async function toggleFav() { await call('vault-favorite', { id: S.item.id }); S.item.favorite = !S.item.favorite; renderAll(); renderDetail(); }
async function trashItem() {
  const id = S.item.id, title = S.item.title || 'Item';
  await call('vault-trash', { id });
  S.item = null; S.selId = null;
  renderAll();
  toast(`“${title}” moved to trash`, { action: { label: 'Undo', run: run(async () => { await call('vault-restore', { id }); renderAll(); select(id); }) } });
}
async function purgeItem() {
  if (!(await confirmBox('Delete forever?', `“${S.item.title || 'This item'}” will be permanently deleted. This can’t be undone.`, { ok: 'Delete forever', danger: true }))) return;
  await call('vault-purge', { id: S.item.id });
  S.item = null; S.selId = null;
  toast('Deleted permanently');
  renderAll();
}

// ---------- editor ----------
function newItem(type = 'login') {
  return run(async () => {
    if (!(await leaveEditor())) return;
    S.mode = 'new';
    S.edit = { type, title: '', notes: '', favorite: S.view.kind === 'fav', tags: S.view.kind === 'tag' ? [S.view.value] : [],
      folderId: S.view.kind === 'folder' ? S.view.value : null, custom: [] };
    if (S.view.kind === 'type') S.edit.type = S.view.value;
    if (S.edit.type === 'login') S.edit.password = (await call('vault-generate', genOpts())).password;
    renderEditor();
  })();
}
function editItem() { if (!S.item || S.item.deletedAt) return; S.mode = 'edit'; S.edit = structuredClone(S.item); renderEditor(); }

function renderEditor() {
  const e = S.edit, T = TYPES[e.type];
  const isNew = S.mode === 'new';
  const fieldInput = f => {
    const v = esc(e[f.key] || '');
    if (f.kind === 'multiline') return `<label class="l">${esc(f.label)}<textarea class="field" data-k="${f.key}" rows="3" spellcheck="false">${v}</textarea></label>`;
    if (f.kind === 'totp') return `<label class="l">Authenticator key (TOTP)<input class="field mono" type="password" data-k="totp" value="${v}" autocomplete="off" spellcheck="false"
      placeholder="Setup key from the site, or an otpauth:// link"></label>`;
    if (f.kind === 'secret') return `<label class="l">${esc(f.label)}<div class="pw">
        <input class="field mono" type="password" data-k="${f.key}" value="${v}" autocomplete="off" spellcheck="false">
        <button type="button" class="btn ghost icon-btn" data-peek title="Show / hide">${ic('eye')}</button>
        ${f.generate ? `<button type="button" class="btn ghost icon-btn" data-gen title="Generate (Ctrl+G)">${ic('dice')}</button>` : ''}</div>
        ${f.key === 'password' ? meterHtml(e.password) : ''}</label>`;
    return `<label class="l">${esc(f.label)}<input class="field" data-k="${f.key}" value="${v}" autocomplete="off" spellcheck="false"
      ${f.key === 'expiry' ? 'placeholder="MM/YY" maxlength="7"' : f.kind === 'url' ? 'placeholder="example.com"' : ''}></label>`;
  };
  $('#detail').innerHTML = `<div class="d-wrap"><form class="ed" id="edForm" autocomplete="off">
    <h2 style="margin:0 0 4px">${isNew ? 'New ' + T.label.toLowerCase() : 'Edit ' + esc(e.title || T.label)}</h2>
    ${isNew ? `<div class="typepick">${Object.entries(TYPES).map(([k, t]) => `<button type="button" data-type="${k}" class="${k === e.type ? 'on' : ''}">${ic(t.icon)}${t.label}</button>`).join('')}</div>` : ''}
    <label class="l">Name<input class="field" data-k="title" value="${esc(e.title)}" placeholder="${e.type === 'login' ? 'e.g. GitHub' : 'Name'}" spellcheck="false"></label>
    ${T.fields.map(fieldInput).join('')}
    <div class="grid2">
      <label class="l">Folder<select class="field" data-k="folderId"><option value="">No folder</option>
        ${S.folders.map(f => `<option value="${esc(f.id)}" ${f.id === e.folderId ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}
        <option value="__new">+ New folder…</option></select></label>
      <label class="l">Tags<input class="field" data-k="tags" value="${esc(e.tags.join(', '))}" placeholder="work, banking" spellcheck="false"></label>
    </div>
    <label class="l">${e.type === 'note' ? 'Note' : 'Notes'}<textarea class="field" data-k="notes" rows="${e.type === 'note' ? 10 : 3}" spellcheck="false">${esc(e.notes)}</textarea></label>
    <div class="card" style="margin:0"><div class="card-h">Custom fields</div><div style="display:grid;gap:8px;padding:12px 16px">
      ${e.custom.map((c, i) => `<div class="custom-row" data-ci="${i}">
        <input class="field" data-c="label" value="${esc(c.label)}" placeholder="Label" spellcheck="false">
        <input class="field${c.secret ? ' mono' : ''}" data-c="value" type="${c.secret ? 'password' : 'text'}" value="${esc(c.value)}" placeholder="Value" spellcheck="false" autocomplete="off">
        <label class="switch" title="Hidden like a password"><input type="checkbox" data-c="secret" ${c.secret ? 'checked' : ''}>Hidden</label>
        <button type="button" class="ibtn" data-cdel title="Remove">${ic('x')}</button></div>`).join('')}
      <button type="button" class="btn ghost" data-cadd style="justify-self:start">${ic('plus')}Add field</button></div></div>
    <label class="switch"><input type="checkbox" data-k="favorite" ${e.favorite ? 'checked' : ''}>Favorite</label>
    <div class="err" id="edErr"></div>
    <div class="ed-foot"><button type="button" class="btn ghost" data-cancel>Cancel</button><button class="btn primary">${ic('shield')}Save</button></div>
  </form></div>`;
  const first = $('#edForm [data-k="title"]');
  setTimeout(() => first.focus(), 20);
}
function readEditor() { // DOM -> S.edit, so re-renders (type switch, add field) keep what was typed
  const e = S.edit, f = $('#edForm');
  if (!f) return e;
  f.querySelectorAll('[data-k]').forEach(el => {
    const k = el.dataset.k;
    if (k === 'favorite') e.favorite = el.checked;
    else if (k === 'tags') e.tags = el.value.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
    else if (k === 'folderId') e.folderId = el.value && el.value !== '__new' ? el.value : null;
    else e[k] = el.value;
  });
  e.custom = [...f.querySelectorAll('.custom-row')].map(r => ({ ...(e.custom[+r.dataset.ci] || {}),
    label: r.querySelector('[data-c=label]').value, value: r.querySelector('[data-c=value]').value, secret: r.querySelector('[data-c=secret]').checked }));
  return e;
}
$('#detail').addEventListener('input', e => {
  if (!$('#edForm')) return;
  S.dirty = true;
  if (e.target.dataset.k === 'password') { const m = e.target.closest('label').querySelector('.strength'); if (m) m.outerHTML = meterHtml(e.target.value); }
});
$('#detail').addEventListener('change', run(async e => {
  if (e.target.dataset.k === 'folderId' && e.target.value === '__new') {
    readEditor();
    const id = await folderBox();
    if (id) S.edit.folderId = id;
    renderEditor();
  }
  if (e.target.dataset.c === 'secret') { const v = e.target.closest('.custom-row').querySelector('[data-c=value]'); v.type = e.target.checked ? 'password' : 'text'; v.classList.toggle('mono', e.target.checked); }
}));
$('#detail').addEventListener('click', run(async e => {
  if (!$('#edForm')) return;
  const t = e.target;
  const tp = t.closest('[data-type]');
  if (tp) {
    readEditor(); S.edit.type = tp.dataset.type;
    if (S.edit.type === 'login' && !S.edit.password) S.edit.password = (await call('vault-generate', genOpts())).password;
    return renderEditor();
  }
  if (t.closest('[data-peek]')) { const i = t.closest('.pw').querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; return; }
  if (t.closest('[data-gen]')) return generatorBox(pw => { const i = $('#edForm [data-k=password]'); i.value = pw; i.dispatchEvent(new Event('input', { bubbles: true })); });
  if (t.closest('[data-cadd]')) { readEditor(); S.edit.custom.push({ label: '', value: '', secret: false }); S.dirty = true; renderEditor(); return $('#edForm .custom-row:last-of-type input').focus(); }
  const del = t.closest('[data-cdel]');
  if (del) { readEditor(); S.edit.custom.splice(+del.closest('.custom-row').dataset.ci, 1); S.dirty = true; return renderEditor(); }
  if (t.closest('[data-cancel]')) return cancelEdit();
}));
$('#detail').addEventListener('submit', run(async e => {
  e.preventDefault();
  if (e.target.id === 'edForm') await saveEditor();
}));
async function saveEditor() {
  const item = readEditor();
  try {
    const r = await call('vault-save', { item });
    S.mode = 'view'; S.dirty = false; S.edit = null;
    toast('Saved');
    S.selId = null;
    renderAll();
    await select(r.id);
  } catch (x) { $('#edErr').textContent = x.message; }
}
async function cancelEdit() {
  if (S.dirty && !(await confirmBox('Discard changes?', 'Your edits to this item will be lost.', { ok: 'Discard', danger: true }))) return false;
  S.mode = 'view'; S.dirty = false; S.edit = null;
  renderDetail();
  return true;
}
const leaveEditor = () => (S.mode === 'view' ? true : cancelEdit());

// ---------- generator ----------
const genOpts = () => ({ length: 20, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: true, ...JSON.parse(localStorage.gen || '{}') });
function colorize(pw) { return [...pw].map(c => /\d/.test(c) ? `<span class="d">${esc(c)}</span>` : /[^a-z]/i.test(c) ? `<span class="y">${esc(c)}</span>` : esc(c)).join(''); }
function generatorBox(onUse) {
  const o = genOpts();
  const sw = (k, label) => `<label class="switch"><input type="checkbox" data-o="${k}" ${o[k] ? 'checked' : ''}>${label}</label>`;
  modal(`<h3>Password generator</h3>
    <div class="gen-out mono" id="gOut"></div>
    <div class="strength" id="gStr"><div class="bars"><i></i><i></i><i></i><i></i></div><span></span></div>
    <div class="range">Length<input type="range" id="gLen" min="8" max="64" value="${o.length}"><b id="gLenV">${o.length}</b></div>
    <div class="gen-opts">${sw('upper', 'A–Z')}${sw('lower', 'a–z')}${sw('digits', '0–9')}${sw('symbols', '!@#$')}${sw('avoidAmbiguous', 'Avoid look-alikes (l, 1, O, 0)')}</div>
    <div class="foot"><button class="btn ghost" data-regen>${ic('regen')}Regenerate</button><button class="btn ghost" data-copy>${ic('copy')}Copy</button>
      ${onUse ? `<button class="btn primary" data-use>Use password</button>` : `<button class="btn primary" data-x>Done</button>`}</div>`, {
    onMount: (m, close) => {
      let pw = '';
      const gen = run(async () => {
        const opts = { length: +m.querySelector('#gLen').value };
        m.querySelectorAll('[data-o]').forEach(i => { opts[i.dataset.o] = i.checked; });
        localStorage.gen = JSON.stringify(opts);
        const r = await call('vault-generate', opts);
        pw = r.password;
        m.querySelector('#gOut').innerHTML = colorize(pw);
        const s = m.querySelector('#gStr'); s.dataset.s = r.strength.score; s.querySelector('span').textContent = `${r.strength.label} · ${r.strength.bits} bits`;
      });
      m.querySelector('#gLen').oninput = () => { m.querySelector('#gLenV').textContent = m.querySelector('#gLen').value; gen(); };
      m.querySelectorAll('[data-o]').forEach(i => { i.onchange = gen; });
      m.querySelector('[data-regen]').onclick = gen;
      m.querySelector('[data-copy]').onclick = run(async () => { await call('vault-copy-generated'); toast(`Password copied · clears in ${S.clear}s`); });
      if (onUse) m.querySelector('[data-use]').onclick = () => { onUse(pw); close(); };
      else m.querySelector('[data-x]').onclick = () => close();
      gen();
    },
  });
}
$('#tbGen').onclick = () => generatorBox(S.mode !== 'view' && $('#edForm [data-k=password]') ? pw => { const i = $('#edForm [data-k=password]'); i.value = pw; i.dispatchEvent(new Event('input', { bubbles: true })); } : null);

// ---------- settings ----------
$('#tbSettings').onclick = run(async () => {
  const { settings: st } = await api.invoke('state');
  const seg = ['system', 'dark', 'light'].map(t => `<button data-theme="${t}" class="${st.theme === t ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('');
  modal(`<h3>Settings</h3>
    <div>
      <div class="set-row"><div>Theme<div class="d">System follows your Windows setting.</div></div><div class="seg">${seg}</div></div>
      <div class="set-row"><div>Auto-lock<div class="d">Lock the vault after it hasn't been used for a while.</div></div>
        <select class="field" id="stLock" style="width:150px">${[[0, 'Never'], [1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [240, '4 hours'], [+st.vaultLock, st.vaultLock + ' minutes']].filter((o, i, a) => a.findIndex(x => x[0] === o[0]) === i).map(([v, l]) => `<option value="${v}" ${+st.vaultLock === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="set-row"><div>Lock with Windows<div class="d">Also lock when you lock Windows or the PC sleeps.</div></div><label class="switch"><input type="checkbox" id="stLockWin" ${st.vaultLockWin ? 'checked' : ''}></label></div>
      <div class="set-row"><div>Clear clipboard<div class="d">Seconds before a copied secret is wiped.</div></div><input class="field" type="number" min="5" max="300" id="stClear" value="${st.clipClear}"></div>
      <div class="set-row"><div>Hide vault from screenshots<div class="d">Screen captures and shares show a blank window.</div></div><label class="switch"><input type="checkbox" id="stProt" ${st.vaultProtect ? 'checked' : ''}></label></div>
      ${S.status === 'unlocked' ? `<div class="set-row"><div>Master password<div class="d">Re-encrypts the vault with a new key.</div></div><button class="btn ghost" id="stMaster">Change…</button></div>
      <div class="set-h">Backup &amp; import</div>
      <div class="set-row"><div>Encrypted backup<div class="d">A copy of your vault, locked with your current master password.</div></div>
        <div class="btnrow"><button class="btn ghost" id="stBackup">Back up…</button><button class="btn ghost" id="stRestore">Restore…</button></div></div>
      <div class="set-row"><div>Import<div class="d">CSV from Chrome, Edge, Brave, Firefox, Bitwarden or 1Password. Duplicates are skipped.</div></div><button class="btn ghost" id="stImport">Import CSV…</button></div>
      <div class="set-row"><div>Tidy names<div class="d">Logins named like accounts.riotgames.com get the site’s real name (Riot Games). Names you typed are kept.</div></div><button class="btn ghost" id="stTidy">Tidy names</button></div>
      <div class="set-row"><div>Export<div class="d">Unencrypted CSV. Anyone with the file can read every password.</div></div><button class="btn danger" id="stExport">Export CSV…</button></div>` : ''}
    </div>
    ${S.status === 'unlocked' ? '<div class="set-h">Google Drive sync</div><div id="gdBox"></div>' : ''}
    <div class="set-h">Phone (over Wi-Fi)</div><div id="phBox"></div>
    <div class="set-h">Browser extension</div><div id="afBox"></div>
    <div class="foot"><button class="btn primary" data-x>Done</button></div>`, {
    onMount: (m, close) => {
      drawAutofill(m.querySelector('#afBox'));
      drawPhone(m.querySelector('#phBox'));
      if (m.querySelector('#gdBox')) drawDrive(m.querySelector('#gdBox'));
      m.querySelectorAll('[data-theme]').forEach(b => { b.onclick = () => { api.send('settings', { theme: b.dataset.theme }); m.querySelectorAll('[data-theme]').forEach(x => x.classList.toggle('on', x === b)); }; });
      m.querySelector('#stLock').onchange = e => api.send('settings', { vaultLock: e.target.value });
      m.querySelector('#stLockWin').onchange = e => api.send('settings', { vaultLockWin: e.target.checked });
      m.querySelector('#stClear').onchange = e => { api.send('settings', { clipClear: e.target.value }); S.clear = Math.max(5, Math.min(300, +e.target.value || 30)); };
      m.querySelector('#stProt').onchange = e => api.send('settings', { vaultProtect: e.target.checked });
      const mb = m.querySelector('#stMaster');
      if (mb) mb.onclick = () => { close(); changeMasterBox(); };
      const on = (id, fn) => { const b = m.querySelector(id); if (b) b.onclick = run(fn); };
      on('#stBackup', async () => { const r = await call('vault-backup'); if (!r.cancelled) toast('Encrypted backup saved: ' + r.path.split(/[\\/]/).pop()); });
      on('#stRestore', async () => { const r = await call('vault-backup-pick'); if (!r.cancelled) { close(); restoreBox(r.name); } });
      on('#stImport', async () => {
        const r = await call('vault-import');
        if (r.cancelled) return;
        renderAll();
        toast(`Imported ${r.added} item${r.added === 1 ? '' : 's'} from ${r.format}${r.skipped ? ` · ${r.skipped} duplicate${r.skipped === 1 ? '' : 's'} skipped` : ''}`, { ms: 5000 });
      });
      on('#stTidy', async () => {
        const b = m.querySelector('#stTidy');
        b.disabled = true; b.textContent = 'Looking up names…';
        try {
          const r = await call('vault-tidy-names');
          renderAll();
          toast(r.renamed ? `Renamed ${r.renamed} login${r.renamed === 1 ? '' : 's'}` : 'All names already look fine');
        } finally { b.disabled = false; b.textContent = 'Tidy names'; }
      });
      on('#stExport', async () => {
        if (!(await confirmBox('Export without encryption?', 'The CSV file will contain every password in plain text. Store it somewhere safe and delete it when you’re done.', { ok: 'Export anyway', danger: true }))) return;
        const r = await call('vault-export-csv');
        if (!r.cancelled) toast(`Exported ${r.count} items. Delete the file when you’re done with it.`, { ms: 6000 });
      });
      m.querySelector('[data-x]').onclick = () => close();
    },
  });
});
// Google Drive sync: connect / sync now / disconnect. Only the encrypted vault file goes to Drive.
const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : new Date(t).toLocaleString(); };
async function drawDrive(box) {
  const st = await api.invoke('vault-sync-state');
  if (!st.configured) { box.innerHTML = '<div class="set-row"><div>Not available<div class="d">This build has no Google sign-in set up (google-oauth.json).</div></div></div>'; return; }
  box.innerHTML = st.account
    ? `<div class="set-row"><div>${esc(st.account)}<div class="d">${st.error ? `<span style="color:var(--danger,#e5484d)">${esc(st.error)}</span>` : st.lastSync ? 'Synced ' + ago(st.lastSync) : 'Syncing…'}</div></div>
        <div class="btnrow">${st.needPassword ? '<button class="btn primary" id="gdPw">Enter password…</button>' : '<button class="btn ghost" id="gdNow">Sync now</button>'}<button class="btn ghost" id="gdOff">Disconnect</button></div></div>`
    : `<div class="set-row"><div>Back up and sync with Google Drive<div class="d">Your vault stays encrypted with your master password; Google only stores the locked file, in a hidden app folder. Sign in with the same account on another PC to get your passwords there.</div></div>
        <button class="btn primary" id="gdOn">Connect…</button></div>`;
  const on = (id, fn) => { const b = box.querySelector(id); if (b) b.onclick = run(async () => { b.disabled = true; try { await fn(b); } finally { drawDrive(box); } }); };
  on('#gdOn', async b => {
    b.textContent = 'Waiting for browser…';
    const r = await call('vault-drive-connect');
    renderAll();
    if (r.sync.needPassword) syncPasswordBox(); else toast('Connected to Google Drive · synced');
  });
  on('#gdNow', async b => { b.textContent = 'Syncing…'; await call('vault-sync'); renderAll(); toast('Synced'); });
  on('#gdPw', async () => { if (await syncPasswordBox()) toast('Synced'); });
  on('#gdOff', async () => {
    if (!(await confirmBox('Disconnect Google Drive?', 'This PC stops syncing. The encrypted copy stays on Google Drive, so your other devices keep working.', { ok: 'Disconnect' }))) return;
    await call('vault-drive-disconnect');
    toast('Google Drive disconnected');
  });
}
// Drive's copy is locked with a different master password: changed on another device, or this PC had its own vault.
function syncPasswordBox() {
  return new Promise(res => modal(`<h3>Master password from Google Drive</h3><p class="muted" style="margin:0">The vault on Google Drive is locked with a different master password, probably changed on another device. Enter that password to merge both. <b>This PC will use that password from now on.</b></p>
    <form class="ed"><input type="password" class="field" id="spPw" placeholder="Master password of the Drive vault" autocomplete="off">
    <div class="err" id="spErr"></div>
    <div class="foot"><button type="button" class="btn ghost" data-x>Not now</button><button class="btn primary">Sync</button></div></form>`, {
    onMount: (m, close) => {
      m.querySelector('[data-x]').onclick = () => close(false);
      m.querySelector('form').onsubmit = async e => {
        e.preventDefault();
        const btn = m.querySelector('button.primary');
        btn.disabled = true; btn.textContent = 'Syncing…';
        try { await call('vault-sync', { password: m.querySelector('#spPw').value }); close(true); renderAll(); syncWarned = false; }
        catch (x) { m.querySelector('#spErr').textContent = x.message; btn.disabled = false; btn.textContent = 'Sync'; }
      };
    },
    onClose: v => res(!!v),
  }));
}
// Phone app over Wi-Fi (phone-link.js): pair with a 6-digit code, then the phone fetches the encrypted vault at home.
async function drawPhone(box) {
  const st = await api.invoke('vault-phone-state');
  const ago = t => (t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never');
  box.innerHTML = `<div class="set-row"><div>Sync with my phone<div class="d">The WinEssentials phone app gets your vault from this PC when both are on the same Wi-Fi. It stays encrypted with your master password.</div></div>
      <label class="switch"><input type="checkbox" id="phOn" ${st.enabled ? 'checked' : ''}></label></div>
    <div class="set-row"><div>Shared clipboard<div class="d">Text you copy on this PC is copied on your phone too, ready to paste. Passwords from the vault are never sent.${st.listening ? ' · <b>Phone connected</b>' : ''}</div></div>
      <label class="switch"><input type="checkbox" id="phClip" ${st.clip ? 'checked' : ''}></label></div>
    <div class="set-row"><div>Connect a phone<div class="d">Shows a code to type into the phone app.</div></div><button class="btn ghost" id="phPair">Connect phone…</button></div>
    ${st.phones.length ? `<div class="set-row" style="display:block"><div>Connected phones</div>${st.phones.map(p => `<div class="set-row" style="padding:6px 0">
      <span>${esc(p.name)} <span class="d">· last synced ${esc(ago(p.lastSeen))}</span></span><button class="btn ghost" data-phrm="${esc(p.id)}">Remove</button></div>`).join('')}</div>` : ''}`;
  box.querySelector('#phClip').onchange = run(async e => { await call('vault-phone-clip', { enabled: e.target.checked }); });
  box.querySelector('#phOn').onchange = run(async e => { await call('vault-phone-set', { enabled: e.target.checked }); drawPhone(box); });
  box.querySelector('#phPair').onclick = run(async () => { await call('vault-phone-pair'); pairPhoneBox(() => drawPhone(box)); });
  box.querySelectorAll('[data-phrm]').forEach(b => { b.onclick = run(async () => { await call('vault-phone-remove', { id: b.dataset.phrm }); toast('Phone removed'); drawPhone(box); }); });
}
function pairPhoneBox(after) {
  let timer;
  modal(`<h3>Connect your phone</h3><div id="ppBody"></div><div class="foot"><button class="btn ghost" data-x>Close</button></div>`, {
    onMount: (m, close) => {
      m.querySelector('[data-x]').onclick = () => close();
      const draw = async () => {
        const st = await api.invoke('vault-phone-state');
        const b = m.querySelector('#ppBody');
        if (!b) return clearInterval(timer);
        if (st.pairing && st.pairing.paired) { b.innerHTML = `<p>✓ Connected to <b>${esc(st.pairing.paired)}</b>. It will now get your passwords whenever it's on this Wi-Fi.</p>`; clearInterval(timer); return; }
        if (!st.pairing) { b.innerHTML = '<p class="muted">The code expired. Close this and click Connect phone again.</p>'; clearInterval(timer); return; }
        const left = Math.max(0, Math.round((st.pairing.until - Date.now()) / 1000));
        b.innerHTML = `<ol class="muted" style="margin:0 0 12px;padding-left:18px;line-height:1.7"><li>Connect your phone to the same Wi-Fi as this PC.</li>
          <li>Open WinEssentials on the phone and tap <b>Connect to my PC</b>.</li><li>Type this code:</li></ol>
          <div style="font:600 38px/1.2 ui-monospace,Consolas,monospace;letter-spacing:.18em;text-align:center;padding:10px 0">${st.pairing.code.slice(0, 3)} ${st.pairing.code.slice(3)}</div>
          <p class="d" style="text-align:center;margin:4px 0 0">Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} · If the phone can't find this PC, enter ${st.addresses.map(esc).join(' or ') || 'this PC’s address'}</p>
          <p class="d" style="margin-top:10px">If Windows asks whether WinEssentials may use the network, allow it on private networks.</p>`;
      };
      draw();
      timer = setInterval(draw, 1000);
    },
    onClose: () => { clearInterval(timer); api.invoke('vault-phone-cancel'); after(); },
  });
}
// Browser autofill settings: on/off, how to install the extension, which browsers are approved.
async function drawAutofill(box) {
  const st = await api.invoke('vault-autofill-state');
  box.innerHTML = `<div class="set-row"><div>Fill passwords in Chrome, Edge and Brave<div class="d">Off by default. Each browser must be approved once. Only the current site's logins are ever shared.</div></div>
      <label class="switch"><input type="checkbox" id="afOn" ${st.enabled ? 'checked' : ''}></label></div>
    ${st.enabled ? `<div class="set-row" style="display:block"><div>Install the extension (once per browser)</div>
      <ol class="d" style="margin:6px 0 8px;padding-left:18px;line-height:1.7">
        <li>Open <b>chrome://extensions</b> (Edge: edge://extensions, Brave: brave://extensions) and turn on <b>Developer mode</b>.</li>
        <li>Click <b>Load unpacked</b> and choose the extension folder (the button below opens it and copies its path).</li>
        <li>Click the padlock in the toolbar, press <b>Connect</b>, and approve it here.</li></ol>
      <button class="btn ghost" id="afFolder">${ic('folder')}Open extension folder</button></div>
      <div class="set-row" style="display:block"><div>Approved browsers</div>${st.browsers.length ? st.browsers.map(b => `<div class="set-row" style="padding:6px 0">
        <span>${esc(b.browser)} <span class="d">· since ${esc(new Date(b.added).toLocaleDateString())}</span></span><button class="btn ghost" data-revoke="${esc(b.id)}">Remove</button></div>`).join('')
        : '<div class="d">None yet.</div>'}</div>` : ''}`;
  box.querySelector('#afOn').onchange = run(async e => {
    e.target.disabled = true;
    await call('vault-autofill-set', { enabled: e.target.checked });
    toast(e.target.checked ? 'Browser integration on' : 'Browser integration off. Approved browsers were removed.');
    drawAutofill(box);
  });
  const fb = box.querySelector('#afFolder');
  if (fb) fb.onclick = run(async () => { await call('vault-autofill-folder'); toast('Folder opened · path copied'); });
  box.querySelectorAll('[data-revoke]').forEach(b => { b.onclick = run(async () => { await call('vault-autofill-revoke', { id: b.dataset.revoke }); toast('Browser removed'); drawAutofill(box); }); });
}
function restoreBox(name) {
  modal(`<h3>Restore from backup</h3><p class="muted" style="margin:0">Merging <b>${esc(name)}</b> into your vault. Items you don't have are added; items edited more recently in the backup are updated. Nothing is deleted.</p>
    <form class="ed"><input type="password" class="field" id="rsPw" placeholder="That backup's master password" autocomplete="off">
    <div class="err" id="rsErr"></div>
    <div class="foot"><button type="button" class="btn ghost" data-x>Cancel</button><button class="btn primary">Restore</button></div></form>`, {
    onMount: (m, close) => {
      m.querySelector('[data-x]').onclick = () => close();
      m.querySelector('form').onsubmit = async e => {
        e.preventDefault();
        const btn = m.querySelector('button.primary');
        btn.disabled = true; btn.textContent = 'Restoring…';
        try {
          const r = await call('vault-backup-merge', { password: m.querySelector('#rsPw').value });
          close(); renderAll();
          toast(`Restored: ${r.added} added, ${r.updated} updated`, { ms: 5000 });
        } catch (x) { m.querySelector('#rsErr').textContent = x.message; btn.disabled = false; btn.textContent = 'Restore'; }
      };
    },
  });
}
function changeMasterBox() {
  modal(`<h3>Change master password</h3>
    <form class="ed"><input type="password" class="field" id="cmCur" placeholder="Current master password" autocomplete="current-password">
    <input type="password" class="field" id="cmNew" placeholder="New master password (${S.min}+ characters)" autocomplete="new-password">
    <div class="strength" id="cmStr"><div class="bars"><i></i><i></i><i></i><i></i></div><span></span></div>
    <input type="password" class="field" id="cmNew2" placeholder="Confirm new master password" autocomplete="new-password">
    <div class="err" id="cmErr"></div>
    <div class="foot"><button type="button" class="btn ghost" data-x>Cancel</button><button class="btn primary">Change password</button></div></form>`, {
    onMount: (m, close) => {
      m.querySelector('#cmNew').oninput = () => meter(m.querySelector('#cmStr'), m.querySelector('#cmNew').value);
      m.querySelector('[data-x]').onclick = () => close();
      m.querySelector('form').onsubmit = async e => {
        e.preventDefault();
        const btn = m.querySelector('button.primary');
        try {
          if (m.querySelector('#cmNew').value !== m.querySelector('#cmNew2').value) throw new Error("The new passwords don't match.");
          btn.disabled = true; btn.textContent = 'Re-encrypting…';
          await call('vault-change', { current: m.querySelector('#cmCur').value, next: m.querySelector('#cmNew').value });
          close(); toast('Master password changed. Old backups were removed.');
        } catch (x) { m.querySelector('#cmErr').textContent = x.message; btn.disabled = false; btn.textContent = 'Change password'; }
      };
    },
  });
}

// ---------- keyboard ----------
const SHORTCUTS = [
  ['Ctrl F  or  /', 'Search'], ['↑ ↓', 'Move through items'], ['Enter', 'Copy password / card number'],
  ['Ctrl Shift C', 'Copy username'], ['Ctrl O', 'Open website'], ['Ctrl N', 'New item'], ['Ctrl E', 'Edit'], ['Ctrl S', 'Save'],
 ['Ctrl D', 'Favorite'], ['Del', 'Move to trash'], ['Ctrl G', 'Password generator'], ['Ctrl L', 'Lock'], ['Esc', 'Cancel / close / clear search'], ['?', 'This list'],
];
$('#tbHelp').onclick = run(async () => {
  const { keys } = await api.invoke('hotkeys-get');
  const global = [[keys.vault, 'Open this window from anywhere'], [keys.quick, 'Quick access from anywhere']].filter(([k]) => k).map(([k, d]) => [Hotkeys.display(k), d]);
  modal(`<h3>Keyboard shortcuts</h3><div class="keys">${[...global, ...SHORTCUTS].map(([k, d]) => `<kbd>${esc(k)}</kbd><span>${esc(d)}</span>`).join('')}</div>
  <p class="muted" style="margin:0;font-size:12.5px">Change the global ones in WinEssentials → Settings → Keyboard shortcuts.</p>
  <div class="foot"><button class="btn primary" data-x>Close</button></div>`, { onMount: (m, close) => { m.querySelector('[data-x]').onclick = () => close(); } });
});

function move(delta) {
  const rows = [...document.querySelectorAll('#items .row')];
  if (!rows.length) return;
  const i = rows.findIndex(r => r.dataset.id === S.selId);
  const next = rows[Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + delta))];
  run(select)(next.dataset.id);
}
const primary = it => (it.type === 'login' ? 'password' : it.type === 'card' ? 'number' : null);

document.addEventListener('keydown', run(async e => {
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  if (topModal()) { if (k === 'Escape') { e.preventDefault(); topModal().close(); } return; }
  if (S.status !== 'unlocked') return;
  const inSearch = document.activeElement === $('#q');
  if ((ctrl && k.toLowerCase() === 'f') || (k === '/' && !typing())) { e.preventDefault(); $('#q').focus(); $('#q').select(); return; }
  if (ctrl && k.toLowerCase() === 'l') { e.preventDefault(); return call('vault-lock'); }
  if (ctrl && k.toLowerCase() === 'g') { e.preventDefault(); return $('#tbGen').click(); }
  if (k === '?' && !typing()) return $('#tbHelp').click();
  if (S.mode !== 'view') {
    if (ctrl && k.toLowerCase() === 's') { e.preventDefault(); return saveEditor(); }
    if (k === 'Escape') { e.preventDefault(); return cancelEdit(); }
    return;
  }
  if (ctrl && k.toLowerCase() === 'n') { e.preventDefault(); return newItem(); }
  if (k === 'Escape') { if ($('#q').value) { $('#q').value = ''; $('#q').dispatchEvent(new Event('input')); } else document.activeElement.blur(); return; }
  if ((k === 'ArrowDown' || k === 'ArrowUp') && (inSearch || !typing())) { e.preventDefault(); return move(k === 'ArrowDown' ? 1 : -1); }
  const it = S.item;
  if (!it || (typing() && !inSearch)) return;
  if (k === 'Enter' && primary(it) && it[primary(it)]) { e.preventDefault(); return copyField(primary(it)); }
  if (ctrl && e.shiftKey && k.toLowerCase() === 'c') { e.preventDefault(); return copyField(it.type === 'card' ? 'cardholder' : it.type === 'identity' ? 'email' : 'username'); }
  if (inSearch) return;
  if (ctrl && k.toLowerCase() === 'e') { e.preventDefault(); return editItem(); }
  if (ctrl && k.toLowerCase() === 'd') { e.preventDefault(); return it.deletedAt ? null : toggleFav(); }
  if (ctrl && k.toLowerCase() === 'o' && it.url) { e.preventDefault(); await call('vault-open', { id: it.id }); return renderSidebar(); }
  if (k === 'Delete') { e.preventDefault(); return it.deletedAt ? purgeItem() : trashItem(); }
}));

$('#newBtn').onclick = () => newItem();

// ---------- start ----------
(async () => {
  const st = await api.invoke('vault-status');
  S.clear = st.clear || 30; S.min = st.minMaster || 10;
  if (st.status === 'unlocked') { await call('vault-list'); enterApp(); }
  else showLock(st.status);
})();
