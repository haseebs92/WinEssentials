// WinEssentials browser extension: background worker (popup, shortcut, and the in-page menu/prompt in content.js).
// Every request goes to the WinEssentials app through native messaging, with this browser's pairing token.
// The app decides what to return; it only ever hands out the logins for the tab's own site.
const HOST = 'com.clipboardpanel.vault';

async function token() {
  let { token: t } = await chrome.storage.local.get('token');
  if (!t) {
    t = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
    await chrome.storage.local.set({ token: t });
  }
  return t;
}
// Same 6 characters the app shows in its approval prompt (sha256 of the token), so you can check they match.
async function pairingCode() {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(await token())));
  const hex = [...h.slice(0, 3)].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.slice(0, 3) + '-' + hex.slice(3);
}
const browserName = () => {
  const brands = (navigator.userAgentData && navigator.userAgentData.brands || []).map(b => b.brand).join(' ');
  return /Edge/.test(brands) ? 'Microsoft Edge' : /Brave/.test(brands) ? 'Brave' : /Opera/.test(brands) ? 'Opera' : 'Chrome';
};

async function app(msg) {
  try {
    return await chrome.runtime.sendNativeMessage(HOST, { ...msg, token: await token(), browser: browserName() });
  } catch (e) {
    // Keep the browser's own reason: "host not found" (integration off / not registered) reads very
    // differently from "host has exited" (helper failed to start) when someone is troubleshooting.
    return { error: 'not-installed', detail: String(e && e.message || e),
      message: 'Can’t reach WinEssentials. Make sure it’s running and browser integration is on (Password vault → Settings → Browser extension).' };
  }
}

// Runs inside the page. Fills only if this frame belongs to the expected site (iframes from other sites are skipped).
function fillForm(username, password, site) {
  const host = location.hostname.replace(/^www\./, '');
  if (!(host === site || host.endsWith('.' + site))) return false;
  if (location.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !confirm('This page is not secure (http). Fill your password anyway?')) return false;
  const visible = el => el && !el.disabled && !el.readOnly && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden';
  const set = (el, v) => {
    const proto = Object.getPrototypeOf(el);
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); // works with React/Vue controlled inputs
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const pw = [...document.querySelectorAll('input[type=password]')].find(visible);
  const scope = (pw && pw.form) || document;
  const userSel = 'input[autocomplete=username], input[type=email], input[name*=user i], input[id*=user i], input[name*=login i], input[name*=email i], input[type=text], input:not([type])';
  let user = [...scope.querySelectorAll(userSel)].filter(visible).filter(el => !pw || (el.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING));
  user = user[user.length - 1];
  if (!pw && !user) return false;
  if (user && username) set(user, username);
  if (pw && password) { set(pw, password); pw.focus(); } else if (user) user.focus();
  return true;
}

async function fill(tab, id) {
  const r = await app({ type: 'fill', id, url: tab.url });
  if (r.error) return r;
  const results = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: fillForm, args: [r.username, r.password, r.site] });
  return results.some(x => x.result) ? { ok: true } : { error: 'no-form', message: 'No login form found on this page.' };
}

// ---------- requests from the page's content script (content.js) ----------
// sender.url is the frame's real address (the page can't fake it), so every answer is for that frame's own site.
// A captured sign-in waits in session storage (memory only, gone when the browser closes) until you answer the prompt.
const PENDING_MS = 3 * 60000;
async function sessionMap(key, tabId, value) {
  const { [key]: map = {} } = await chrome.storage.session.get(key);
  if (value === undefined) { const v = map[tabId]; return v && Date.now() - v.at < PENDING_MS * 3 ? v : null; }
  if (value) map[tabId] = { ...value, at: Date.now() }; else delete map[tabId];
  await chrome.storage.session.set({ [key]: map });
}
const pending = (tabId, v) => sessionMap('pending', tabId, v);
async function never(site, add) {
  const { never: list = [] } = await chrome.storage.local.get('never');
  if (add) await chrome.storage.local.set({ never: [...new Set([...list, site])] });
  return list.includes(site);
}

async function fromPage(msg, sender) {
  const tabId = sender.tab.id, url = sender.url;
  switch (msg.type) {
    case 'page-list': return app({ type: 'list', url });
    case 'page-fill': return app({ type: 'fill', id: String(msg.id || ''), url });
    case 'unlock': return app({ type: 'unlock' });
    case 'username-seen': return sessionMap('seen', tabId, { username: String(msg.username).slice(0, 300) });
    case 'captured': {
      const password = String(msg.password || '').slice(0, 1000);
      const seen = await sessionMap('seen', tabId);
      const username = String(msg.username || (seen && seen.username) || '').slice(0, 300);
      if (!password || !/^https?:/.test(url)) return {};
      const c = await app({ type: 'check', url, username, password });
      if (c.error || c.kind === 'same' || (c.site && await never(c.site))) return pending(tabId, null);
      let site = c.site;
      if (!site) try { site = new URL(url).hostname.replace(/^www./, ''); } catch { return {}; }
      await pending(tabId, { url, username, password, site, kind: c.kind || 'new' });
      // single-page sign-ins don't navigate; ask the top frame to offer once the page has settled
      setTimeout(() => chrome.tabs.sendMessage(tabId, { type: 'offer-save' }, { frameId: 0 }).catch(() => {}), 1800);
      return {};
    }
    case 'get-pending': {
      if (sender.frameId !== 0) return null;
      const p = await pending(tabId);
      return p && Date.now() - p.at < PENDING_MS ? { site: p.site, username: p.username, kind: p.kind } : null; // never the password
    }
    case 'save-pending': {
      const p = await pending(tabId);
      if (!p) return { error: 'expired', message: 'That sign-in is too old to save. Sign in again.' };
      const r = await app({ type: 'save', url: p.url, username: p.username, password: p.password });
      if (r.status === 'locked') { app({ type: 'unlock' }); return r; }
      if (!r.error) await pending(tabId, null);
      return r;
    }
    case 'never-pending': { const p = await pending(tabId); if (p) await never(p.site, true); return pending(tabId, null); }
    case 'dismiss-pending': return pending(tabId, null);
  }
  return { error: 'unknown' };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (sender.tab) return reply((await fromPage(msg, sender)) || {});
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (msg.type === 'fill') return reply(await fill(tab, msg.id));
    if (msg.type === 'list') return reply({ ...(await app({ type: 'list', url: tab.url })), url: tab.url });
    if (msg.type === 'code') return reply({ code: await pairingCode() });
    reply(await app({ type: msg.type }));
  })();
  return true; // async reply
});

// Ctrl+Shift+L: fill the most recently used login for this site.
chrome.commands.onCommand.addListener(async cmd => {
  if (cmd !== 'fill-login') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const r = await app({ type: 'list', url: tab.url });
  if (r.status === 'locked') return app({ type: 'unlock' });
  if (r.logins && r.logins.length) fill(tab, r.logins[0].id);
});
