// Clipboard Panel browser extension: background worker.
// Every request goes to the Clipboard Panel app through native messaging, with this browser's pairing token.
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
      message: 'Can’t reach Clipboard Panel. Make sure it’s running and browser integration is on (Password vault → Settings → Browser extension).' };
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

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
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
