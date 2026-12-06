// Browser integration, app side: a local named pipe that native-host.js relays browser requests to.
//
// Trust model:
// - Off until the user enables it in Settings; then the native host is registered with the browsers and
//   this pipe listens. Disabling unregisters and closes it.
// - The browser registry entry only allows our extension ID to start the host.
// - Each browser installation has a random token. Unknown tokens get nothing until the user approves the
//   browser in a prompt showing a code that the extension shows too. Only token hashes are stored.
// - A paired browser can also add a login, or update the password of an existing one for the same site and
//   username (the "save password?" prompt). It can't read, list or delete anything else.
// - Answers are limited to the requesting tab's site (vault-service matches by registrable domain), and
//   the vault must be unlocked. Nothing is ever sent for another site, and no full vault listing exists.
// Limitation: any program already running as this Windows user could read the extension's token and
// speak this protocol. Such a program could equally read the browser's own password store or keylog.
const net = require('net');
const crypto = require('crypto');

const HEX64 = /^[0-9a-f]{64}$/;
const codeOf = hash => (hash.slice(0, 3) + '-' + hash.slice(3, 6)).toUpperCase();

function createAutofillServer({ pipe, autofill, tokens, saveTokens, approve, onUnlock }) {
  let server = null, approving = null;

  async function respond(msg) {
    if (!msg || typeof msg !== 'object' || !HEX64.test(String(msg.token || ''))) return { error: 'bad-request' };
    const hash = crypto.createHash('sha256').update(msg.token).digest('hex');
    const paired = tokens().some(t => t.hash === hash);
    const browser = String(msg.browser || 'Browser').replace(/[^\w .-]/g, '').slice(0, 40) || 'Browser';

    if (msg.type === 'pair') {
      if (paired) return { paired: true };
      if (approving) return { error: 'busy', message: 'Another approval is already waiting in WinEssentials.' };
      approving = approve(codeOf(hash), browser);
      try {
        if (!(await approving)) return { error: 'denied', message: 'Not approved in WinEssentials.' };
      } finally { approving = null; }
      saveTokens([...tokens().filter(t => t.hash !== hash), { hash, browser, added: Date.now() }]);
      return { paired: true };
    }
    if (!paired) return { error: 'not-paired' };

    const status = autofill.status();
    if (msg.type === 'unlock') { onUnlock(); return { status }; }
    if (status !== 'unlocked') return { status };
    if (msg.type === 'list') return { status, logins: autofill.list(String(msg.url || '')) };
    if (msg.type === 'fill') return { status, ...autofill.fill(String(msg.id || ''), String(msg.url || '')) };
    const login = [String(msg.url || ''), String(msg.username || ''), String(msg.password || '')];
    if (msg.type === 'check') return { status, ...autofill.check(...login) };
    if (msg.type === 'save') return { status, ...autofill.save(...login) };
    return { status };
  }

  // Any failure (wrong site, locked mid-request, bad id) becomes an error reply, never a crash.
  const handle = msg => respond(msg).catch(e => ({ error: 'failed', message: e.message }));

  function start() {
    if (server) return;
    server = net.createServer(sock => {
      let buf = '';
      sock.setEncoding('utf8');
      sock.setTimeout(150000, () => sock.destroy());
      sock.on('error', () => {});
      sock.on('data', async d => {
        buf += d;
        if (buf.length > 64 * 1024) return sock.destroy();
        const i = buf.indexOf('\n');
        if (i < 0) return;
        let msg;
        try { msg = JSON.parse(buf.slice(0, i)); } catch { return sock.destroy(); }
        const res = await handle(msg);
        sock.end(JSON.stringify(res) + '\n');
      });
    });
    server.on('error', () => { server = null; });
    server.listen(pipe);
  }
  function stop() { if (server) { server.close(); server = null; } }

  return { start, stop, handle, get running() { return !!server; } };
}

module.exports = { createAutofillServer, codeOf };
