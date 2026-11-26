// Quick launcher (Ctrl+Shift+Space): search the vault and copy / open without leaving what you're doing.
'use strict';
const $ = s => document.querySelector(s);
applyIcons();

let status = null, items = [], rows = [], sel = 0, clearSecs = 30;

const ACTIONS = [
  { id: 'gen', title: 'Generate a password', sub: 'Copies a new strong password', icon: 'dice', words: 'generate new password random' },
  { id: 'open', title: 'Open the vault', sub: 'Full window', icon: 'grid', words: 'open vault window manage' },
  { id: 'lock', title: 'Lock the vault', sub: 'Requires the master password to open again', icon: 'lock', words: 'lock' },
];

async function call(ch, arg) {
  const r = await api.invoke(ch, arg);
  if (r && r.error) {
    if (/locked/i.test(r.error)) { status = 'locked'; draw(); }
    throw new Error(r.error);
  }
  return r;
}

async function refresh() {
  const st = await api.invoke('vault-status');
  status = st.status; clearSecs = st.clear || 30;
  items = status === 'unlocked' ? (await call('vault-list')).items.filter(i => !i.deletedAt) : [];
  draw();
}

function search(q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  let list = items;
  if (terms.length) list = list.filter(it => terms.every(t => it.search.includes(t)));
  return list.sort((a, b) => terms.length
    ? (b.title.toLowerCase().startsWith(terms[0]) - a.title.toLowerCase().startsWith(terms[0])) || (b.lastUsed - a.lastUsed) || a.title.localeCompare(b.title)
    : (b.favorite - a.favorite) || (b.lastUsed - a.lastUsed) || a.title.localeCompare(b.title)).slice(0, 40);
}

function draw() {
  const q = $('#q').value.trim();
  const res = $('#res');
  if (status !== 'unlocked') {
    $('#q').type = 'password';
    $('#q').placeholder = status === 'none' ? 'No vault yet: press Enter to create one' : 'Master password to unlock';
    res.innerHTML = `<div class="lock-msg">${ic('lock')}<b style="color:var(--text)">${status === 'none' ? 'Set up your vault first' : 'Vault is locked'}</b>
      <span id="lmsg">${status === 'none' ? 'Press Enter to open the vault window.' : 'Type your master password and press Enter.'}</span></div>`;
    $('#foot').innerHTML = '';
    rows = [];
    return;
  }
  $('#q').type = 'text';
  $('#q').placeholder = 'Search passwords, cards, notes…';
  const found = search(q);
  const acts = ACTIONS.filter(a => !q || a.words.includes(q.toLowerCase().split(/\s+/)[0]));
  rows = [...found.map(it => ({ kind: 'item', it })), ...(q && !acts.length ? [] : acts.map(a => ({ kind: 'act', a })))];
  sel = Math.min(sel, Math.max(0, rows.length - 1));
  res.innerHTML = (found.length ? `<div class="sect">${q ? 'Results' : 'Favorites & recent'}</div>` : q ? `<div class="lock-msg">No matches for “${esc(q)}”</div>` : '')
    + rows.map((r, i) => {
      if (r.kind === 'act') return (i === found.length ? '<div class="sect">Actions</div>' : '') + `<div class="lrow act${i === sel ? ' sel' : ''}" data-i="${i}">
        <span class="tile">${ic(r.a.icon)}</span><div class="meta"><div class="t">${esc(r.a.title)}</div><div class="s">${esc(r.a.sub)}</div></div></div>`;
      const it = r.it;
      return `<div class="lrow${i === sel ? ' sel' : ''}" data-i="${i}">${tile(it)}<div class="meta"><div class="t">${esc(it.title)}</div>
        <div class="s">${esc(it.subtitle || '')}</div></div><div class="acts">
        ${it.username ? `<button class="ibtn" data-do="user" title="Copy username (Shift+Enter)">${ic('id')}</button>` : ''}
        ${it.copyable.includes('password') || it.copyable.includes('number') ? `<button class="ibtn" data-do="secret" title="Copy (Enter)">${ic('key')}</button>` : ''}
        ${it.hasTotp ? `<button class="ibtn" data-do="totp" title="Copy one-time code (Alt+Enter)">${ic('clock')}</button>` : ''}
        ${it.url ? `<button class="ibtn" data-do="open" title="Open website (Ctrl+Enter)">${ic('ext')}</button>` : ''}</div></div>`;
    }).join('');
  $('#res .sel')?.scrollIntoView({ block: 'nearest' });
  const cur = rows[sel];
  $('#foot').innerHTML = cur && cur.kind === 'item'
    ? `<span><kbd>Enter</kbd>${cur.it.type === 'card' ? 'Copy number' : cur.it.type === 'login' ? 'Copy password' : 'Open in vault'}</span>`
      + (cur.it.username ? '<span><kbd>Shift Enter</kbd>Copy username</span>' : '') + (cur.it.hasTotp ? '<span><kbd>Alt Enter</kbd>Copy code</span>' : '')
      + (cur.it.url ? '<span><kbd>Ctrl Enter</kbd>Open site + copy password</span>' : '') + '<span><kbd>↑↓</kbd>Move</span>'
    : '<span><kbd>Enter</kbd>Run</span><span><kbd>↑↓</kbd>Move</span>';
}

function done(msg) {
  const f = document.createElement('div');
  f.className = 'flash'; f.textContent = msg;
  $('#box').appendChild(f);
  setTimeout(() => { api.send('launcher-hide'); f.remove(); }, 650);
}
const fail = e => { const s = $('#res .sel .s') || $('#lmsg'); if (s) { s.textContent = e.message; s.style.color = 'var(--danger)'; } };

async function runRow(i, mode = 'secret') {
  const r = rows[i];
  if (!r) return;
  try {
    if (r.kind === 'act') {
      if (r.a.id === 'gen') { await call('vault-generate', {}); await call('vault-copy-generated'); return done('New password copied'); }
      if (r.a.id === 'open') { api.send('vault-window'); return api.send('launcher-hide'); }
      if (r.a.id === 'lock') { await call('vault-lock'); return api.send('launcher-hide'); }
    }
    const it = r.it;
    if (mode === 'user') { if (!it.username) return; await call('vault-copy', { id: it.id, field: 'username' }); return done('Username copied'); }
    if (mode === 'totp') { if (!it.hasTotp) return; await call('vault-copy', { id: it.id, field: 'totp' }); return done('Code copied'); }
    if (mode === 'open') {
      if (!it.url) return;
      await call('vault-open', { id: it.id });
      if (it.hasPassword) await call('vault-copy', { id: it.id, field: 'password' });
      return done(it.hasPassword ? 'Opened · password copied' : 'Opened');
    }
    const field = it.type === 'login' ? 'password' : it.type === 'card' ? 'number' : null;
    if (field && it.copyable.includes(field)) { await call('vault-copy', { id: it.id, field }); return done(`Copied · clears in ${clearSecs}s`); }
    api.send('vault-window'); api.send('launcher-hide'); // notes / identities: open the full view
  } catch (e) { fail(e); }
}

$('#q').addEventListener('input', () => { if (status === 'unlocked') { sel = 0; draw(); } });
$('#bar').addEventListener('submit', async e => {
  e.preventDefault();
  if (status === 'unlocked') return;
  if (status === 'none') { api.send('vault-window'); return api.send('launcher-hide'); }
  $('#lmsg').textContent = 'Unlocking…'; $('#lmsg').style.color = '';
  try { await call('vault-unlock', { password: $('#q').value }); $('#q').value = ''; await refresh(); }
  catch (x) { $('#lmsg').textContent = x.message; $('#lmsg').style.color = 'var(--danger)'; $('#q').select(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); return api.send('launcher-hide'); }
  if (status !== 'unlocked') return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(rows.length, 1); return draw(); }
  if (e.key === 'Enter') { e.preventDefault(); runRow(sel, e.shiftKey ? 'user' : e.altKey ? 'totp' : e.ctrlKey ? 'open' : 'secret'); }
});
$('#res').addEventListener('mousemove', e => { const r = e.target.closest('.lrow'); if (r && +r.dataset.i !== sel) { sel = +r.dataset.i; draw(); } });
$('#res').addEventListener('click', e => {
  const r = e.target.closest('.lrow');
  if (!r) return;
  const b = e.target.closest('[data-do]');
  runRow(+r.dataset.i, b ? b.dataset.do : 'secret');
});

api.on('launcher-shown', () => { $('#q').value = ''; sel = 0; refresh().then(() => $('#q').focus()); });
api.on('vault-locked', () => { status = 'locked'; items = []; draw(); });
refresh();
