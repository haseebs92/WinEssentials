// Google Drive transport for vault sync. Sign-in runs in the system browser (OAuth loopback + PKCE), and
// the only file stored is the already-encrypted vault, in Drive's hidden per-app folder (appDataFolder):
// it doesn't show up in the user's Drive, and this app can't see anything else there. Google never gets
// the master password or the key. The refresh token is kept encrypted with Windows DPAPI (safeStorage).
//
// Setup (once, by whoever builds the app): Google Cloud console → APIs & Services → enable "Google Drive API",
// OAuth consent screen (External, publish it: these scopes need no verification), Credentials → Create
// OAuth client ID → "Desktop app". Put its id and secret in google-oauth.json next to this file:
//   { "clientId": "....apps.googleusercontent.com", "clientSecret": "..." }
// (Google treats a desktop app's secret as public; it can't be kept secret in a shipped app.)
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SCOPE = 'openid email https://www.googleapis.com/auth/drive.appdata';
const NAME = 'vault.cpvault';
const API = 'https://www.googleapis.com';
const b64url = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let config = {};
try { config = JSON.parse(fs.readFileSync(path.join(__dirname, 'google-oauth.json'), 'utf8')); } catch {}

function createDrive({ file, openExternal, protect }) {
  let acct; // { email, refresh } once loaded
  let access = '', accessUntil = 0, fileId = null;

  const load = () => {
    if (acct !== undefined) return acct;
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); acct = { email: j.email, refresh: protect.decrypt(j.token) }; } catch { acct = null; }
    return acct;
  };
  const store = a => {
    acct = a; access = ''; fileId = null;
    if (a) fs.writeFileSync(file, JSON.stringify({ email: a.email, token: protect.encrypt(a.refresh) }));
    else fs.rmSync(file, { force: true });
  };

  async function tokenCall(params) {
    const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(20000),
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret || '', ...params }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (j.error === 'invalid_grant') { store(null); throw new Error('Google sign-in expired or was revoked. Connect your Google account again.'); }
      throw new Error('Google sign-in failed: ' + (j.error_description || j.error || r.status));
    }
    access = j.access_token; accessUntil = Date.now() + (j.expires_in - 60) * 1000;
    return j;
  }
  async function token() {
    if (!load()) throw new Error('Google Drive isn’t connected.');
    if (!access || Date.now() > accessUntil) await tokenCall({ grant_type: 'refresh_token', refresh_token: acct.refresh });
    return access;
  }
  async function api(url, opts = {}) {
    const go = async () => fetch(API + url, { ...opts, signal: AbortSignal.timeout(60000), headers: { ...opts.headers, authorization: 'Bearer ' + (await token()) } });
    let r = await go();
    if (r.status === 401) { access = ''; r = await go(); }
    if (!r.ok) throw new Error(`Google Drive error ${r.status}.`);
    return r;
  }

  // System-browser sign-in. A one-shot local server on 127.0.0.1 receives the redirect.
  async function connect() {
    if (!config.clientId) throw new Error('Google sign-in isn’t set up in this build (google-oauth.json is missing).');
    const verifier = b64url(crypto.randomBytes(32));
    const state = b64url(crypto.randomBytes(16));
    const srv = http.createServer();
    await new Promise(res => srv.listen(0, '127.0.0.1', res));
    const redirect = `http://127.0.0.1:${srv.address().port}`;
    try {
      const code = await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('Google sign-in timed out.')), 5 * 60000);
        srv.on('request', (req, resp) => {
          const u = new URL(req.url, redirect);
          if (u.pathname !== '/') return resp.writeHead(404).end();
          const code = u.searchParams.get('state') === state && u.searchParams.get('code');
          resp.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
            .end(`<p style="font:16px system-ui;margin:48px">${code ? 'Signed in. You can close this tab and go back to Clipboard Panel.' : 'Sign-in didn’t complete. You can close this tab.'}</p>`);
          clearTimeout(t);
          if (code) res(code);
          else rej(new Error(u.searchParams.get('error') === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in failed.'));
        });
        openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
          client_id: config.clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPE, state,
          code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
          access_type: 'offline', prompt: 'consent',
        }));
      });
      const j = await tokenCall({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
      if (!String(j.scope).includes('drive.appdata')) throw new Error('Allow access to the app’s own Google Drive folder to sync.');
      if (!j.refresh_token) throw new Error('Google didn’t grant offline access. Try connecting again.');
      // id_token came straight from Google over TLS, so its payload can be read without verifying the signature
      const email = JSON.parse(Buffer.from(String(j.id_token).split('.')[1] || '', 'base64url').toString() || '{}').email || 'Google account';
      store({ email, refresh: j.refresh_token });
      access = j.access_token;
      return email;
    } finally { srv.close(); }
  }

  async function disconnect() {
    const a = load();
    store(null);
    if (a) await fetch('https://oauth2.googleapis.com/revoke?' + new URLSearchParams({ token: a.refresh }), { method: 'POST', signal: AbortSignal.timeout(10000) }).catch(() => {});
  }

  async function findId() {
    if (fileId) return fileId;
    const q = new URLSearchParams({ spaces: 'appDataFolder', q: `name='${NAME}' and trashed=false`, fields: 'files(id)', orderBy: 'modifiedTime desc' });
    const { files } = await (await api('/drive/v3/files?' + q)).json();
    return (fileId = files && files[0] ? files[0].id : null);
  }
  // Text of the vault file on Drive, or null if there isn't one yet.
  async function download() {
    const id = await findId();
    return id ? (await api(`/drive/v3/files/${id}?alt=media`)).text() : null;
  }
  async function upload(text) {
    const id = await findId();
    if (id) return void await api(`/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: text });
    const b = 'cpvault' + crypto.randomBytes(12).toString('hex');
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: NAME, parents: ['appDataFolder'] })}\r\n`
      + `--${b}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${b}--`;
    const r = await api('/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'content-type': 'multipart/related; boundary=' + b }, body });
    fileId = (await r.json()).id;
  }

  return { connect, disconnect, download, upload, configured: () => !!config.clientId, account: () => (load() ? load().email : '') };
}

module.exports = { createDrive };
