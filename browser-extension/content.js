// WinEssentials: in-page autofill menu under login fields, and the "save this login?" prompt after you sign in.
// The page can't reach vault data: the UI lives in a closed shadow root, only real (trusted) clicks and keys act,
// and the background asks the app with this frame's real URL, so a frame only ever gets its own site's logins.
(() => {
  if (window.__cpVault) return;
  window.__cpVault = true;

  const send = msg => chrome.runtime.sendMessage(msg).catch(() => ({ error: 'gone' }));
  const visible = el => el && el.isConnected && !el.disabled && !el.readOnly && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const USER = 'input[autocomplete~=username i], input[autocomplete~=email i], input[type=email], input[name*=user i], input[id*=user i], input[name*=login i], input[id*=login i], input[name*=email i], input[id*=email i], input[name*=identifier i]';
  const TEXTY = /^(text|email|tel|)$/i;
  const isPw = el => el instanceof HTMLInputElement && el.type === 'password';
  const isUser = el => el instanceof HTMLInputElement && TEXTY.test(el.type) && el.matches(USER);
  const scopeOf = el => el.form || el.closest('form') || document;
  const pwFields = scope => [...scope.querySelectorAll('input[type=password]')].filter(visible);
  // The username is the last visible text field before the password (same rule as the popup's fill).
  function userFor(scope, pw) {
    const all = [...scope.querySelectorAll('input')].filter(el => TEXTY.test(el.type) && visible(el)
      && (!pw || (el.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING)));
    return all.filter(el => el.matches(USER)).pop() || all.pop() || null;
  }
  const loginField = el => isPw(el) || (isUser(el) && visible(el));
  const setValue = (el, v) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); // works with React/Vue inputs
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hue = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;

  // ---------- UI shell: one closed shadow root; a constructed stylesheet isn't blocked by the page's CSP ----------
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: "Segoe UI", system-ui, sans-serif; }
    .card { position: fixed; background: #fff; color: #18202b; border: 1px solid #dfe3ea; border-radius: 10px;
      box-shadow: 0 8px 28px rgba(0,0,0,.18); font-size: 13px; line-height: 1.4; overflow: hidden; }
    @media (prefers-color-scheme: dark) { .card { background: #1c222d; color: #e6ebf2; border-color: #313a49; } .muted { color: #8b96a8 !important; } .row.sel, .row:hover { background: #262e3b !important; } }
    .menu { padding: 4px; max-height: 280px; overflow-y: auto; }
    .row { display: flex; align-items: center; gap: 10px; padding: 7px 8px; border-radius: 7px; cursor: pointer; }
    .row.sel, .row:hover { background: #eef2f7; }
    .tile { width: 28px; height: 28px; border-radius: 7px; display: grid; place-items: center; color: #fff; font-weight: 600; flex: none; }
    .meta { min-width: 0; flex: 1; } .meta div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .t { font-weight: 600; } .muted { color: #6b7686; font-size: 12px; }
    .foot { padding: 6px 12px 7px; border-top: 1px solid rgba(127,127,127,.18); font-size: 11.5px; }
    .bar { top: 14px; right: 14px; width: 330px; padding: 14px 16px; }
    .bar h1 { font-size: 14px; margin: 0 0 6px; font-weight: 600; }
    .bar .who { margin: 0 0 12px; }
    .btns { display: flex; gap: 8px; justify-content: flex-end; }
    button { font: 600 12.5px "Segoe UI", system-ui, sans-serif; border: 0; border-radius: 7px; padding: 7px 12px; cursor: pointer; background: rgba(127,127,127,.14); color: inherit; }
    button.primary { background: #2f6fed; color: #fff; }
    .brand { display: flex; align-items: center; gap: 6px; }
    .brand svg { width: 13px; height: 13px; flex: none; }`;
  const KEY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2.6 17.4A2 2 0 0 0 2 18.8V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.2a2 2 0 0 0 1.4-.6l.8-.8a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r="1.2"/></svg>';
  let host, root;
  function shell() {
    if (host && host.isConnected) return root;
    host = document.createElement('cp-vault');
    host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;';
    root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
    document.documentElement.appendChild(host);
    return root;
  }

  // ---------- autofill menu under the focused login field ----------
  let menu = null, anchor = null, rows = [], sel = -1, cache = null;
  const list = async () => {
    if (!cache || Date.now() - cache.at > 30000) cache = { at: Date.now(), r: await send({ type: 'page-list' }) };
    return cache.r;
  };
  function place() {
    if (!menu || !anchor) return;
    const r = anchor.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > innerHeight) return closeMenu();
    const w = Math.max(260, Math.min(r.width, 380));
    menu.style.left = Math.max(4, Math.min(r.left, innerWidth - w - 4)) + 'px';
    menu.style.top = (r.bottom + 4 + 220 > innerHeight && r.top > 230 ? r.top - 4 - menu.offsetHeight : r.bottom + 4) + 'px';
    menu.style.width = w + 'px';
  }
  function closeMenu() {
    if (menu) menu.remove();
    menu = null; rows = []; sel = -1;
    removeEventListener('scroll', place, true); removeEventListener('resize', place);
  }
  async function openMenu(field) {
    const r = await list();
    if (document.activeElement !== field) return;
    let html, next;
    if (r.status === 'locked') {
      next = [{ unlock: true }];
      html = `<div class="row" data-i="0"><span class="tile" style="background:#5b6475">${KEY}</span><div class="meta"><div class="t">Unlock WinEssentials</div><div class="muted">to fill your saved login</div></div></div>`;
    } else if (r.logins && r.logins.length) {
      next = r.logins;
      html = next.map((l, i) => `<div class="row" data-i="${i}"><span class="tile" style="background:hsl(${hue(l.title)} 52% 44%)">${esc((l.title.match(/[a-z0-9]/i) || ['?'])[0].toUpperCase())}</span>
        <div class="meta"><div class="t">${esc(l.username || l.title)}</div><div class="muted">${esc(l.username ? l.title : 'No username')}</div></div></div>`).join('');
    } else return closeMenu(); // app not running, browser not connected, or nothing saved for this site: stay out of the way
    closeMenu();
    rows = next;
    anchor = field;
    menu = document.createElement('div');
    menu.className = 'card';
    menu.innerHTML = `<div class="menu">${html}</div><div class="foot muted brand">${KEY}WinEssentials${location.protocol === 'http:' ? ' · this page isn’t secure' : ''}</div>`;
    // act on mousedown: by the time a click arrives the field may have lost focus and closed the menu
    menu.addEventListener('mousedown', e => {
      e.preventDefault();
      const row = e.target.closest('.row');
      if (row && e.isTrusted && e.button === 0) choose(+row.dataset.i);
    });
    shell().appendChild(menu);
    place();
    addEventListener('scroll', place, true); addEventListener('resize', place);
  }
  async function choose(i) {
    const item = rows[i], field = anchor;
    closeMenu();
    if (!item) return;
    if (item.unlock) { cache = null; return send({ type: 'unlock' }); }
    const r = await send({ type: 'page-fill', id: item.id });
    if (r.error || !field) return;
    const scope = scopeOf(field);
    const pw = isPw(field) ? field : pwFields(scope)[0];
    const user = isUser(field) ? field : userFor(scope, pw);
    if (user && r.username) setValue(user, r.username);
    if (pw && r.password) setValue(pw, r.password);
    (pw || user || field).focus();
  }
  const highlight = i => { sel = i; menu && menu.querySelectorAll('.row').forEach((el, j) => el.classList.toggle('sel', j === i)); };

  let tabbed = false;
  document.addEventListener('keydown', e => {
    tabbed = e.key === 'Tab';
    if (!menu || e.target !== anchor || !e.isTrusted) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); highlight((sel + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length); }
    else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); e.stopPropagation(); choose(sel); }
    else if (e.key === 'Escape') closeMenu();
  }, true);
  document.addEventListener('click', e => { if (e.isTrusted && loginField(e.target)) openMenu(e.target); }, true);
  document.addEventListener('focusin', e => { if (e.isTrusted && tabbed && loginField(e.target)) openMenu(e.target); }, true);
  document.addEventListener('focusout', e => { if (e.target === anchor) setTimeout(() => { if (document.activeElement !== anchor) closeMenu(); }, 150); }, true);
  document.addEventListener('input', e => { if (e.target === anchor && e.isTrusted) closeMenu(); }, true);

  // ---------- noticing a sign-in ----------
  function capture(scope) {
    const pws = pwFields(scope).filter(p => p.value);
    if (!pws.length) return;
    const pw = pws.find(p => /new-password/i.test(p.autocomplete)) || pws[pws.length - 1]; // sign-up / change forms: the new one
    const user = userFor(scope, pws[0]);
    send({ type: 'captured', username: user ? user.value.trim() : '', password: pw.value });
    cache = null;
  }
  document.addEventListener('submit', e => capture(e.target), true);
  document.addEventListener('click', e => {
    const b = e.isTrusted && e.target.closest && e.target.closest('button, input[type=submit], input[type=button], [role=button]');
    if (b) capture(scopeOf(b).querySelector('input[type=password]') ? scopeOf(b) : document);
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && isPw(e.target) && e.target.value) capture(scopeOf(e.target)); }, true);
  // Two-step sign-ins (email first, password on the next page): remember the username from the first step.
  document.addEventListener('change', e => {
    if (isUser(e.target) && e.target.value.trim() && !pwFields(scopeOf(e.target)).length) send({ type: 'username-seen', username: e.target.value.trim() });
  }, true);

  // ---------- "save this login?" (top frame only) ----------
  let bar = null;
  async function offerSave() {
    if (window !== top || bar) return;
    if (pwFields(document).length) return; // still on a login form: the sign-in probably failed or isn't done yet
    const p = await send({ type: 'get-pending' });
    if (!p || !p.site || bar) return;
    bar = document.createElement('div');
    bar.className = 'card bar';
    const draw = (title, sub, buttons) => {
      bar.innerHTML = `<h1 class="brand">${KEY}${esc(title)}</h1><p class="who muted">${esc(sub)}</p><div class="btns">${buttons}</div>`;
    };
    const ask = () => draw(p.kind === 'update' ? `Update password for ${p.site}?` : `Save password for ${p.site}?`,
      `${p.username || 'No username'} · ${'•'.repeat(10)}`,
      `${p.kind === 'update' ? '' : '<button data-a="never">Never</button>'}<button data-a="dismiss">Not now</button><button class="primary" data-a="save">${p.kind === 'update' ? 'Update' : 'Save'}</button>`);
    const close = () => { if (bar) bar.remove(); bar = null; };
    ask();
    bar.addEventListener('click', async e => {
      const a = e.isTrusted && e.target.closest('button') && e.target.closest('button').dataset.a;
      if (!a) return;
      if (a !== 'save') { send({ type: a + '-pending' }); return close(); }
      const r = await send({ type: 'save-pending' });
      if (r.status === 'locked') return draw('Unlock WinEssentials to save', 'Your vault is locked. Unlock it in the window that opened, then save again.', '<button data-a="dismiss">Not now</button><button class="primary" data-a="save">Save</button>');
      if (r.error) return draw('Couldn’t save', r.message || r.error, '<button data-a="dismiss">Close</button>');
      draw(r.saved === 'updated' ? 'Password updated in WinEssentials' : 'Saved to WinEssentials', `${p.username || p.site}`, '');
      setTimeout(close, 2200);
    });
    shell().appendChild(bar);
  }
  // After a sign-in the page usually navigates (the new page asks on load); single-page apps don't, so check again shortly.
  chrome.runtime.onMessage.addListener(m => { if (m && m.type === 'offer-save') setTimeout(offerSave, 600); });
  if (window === top) setTimeout(offerSave, 800);
})();
