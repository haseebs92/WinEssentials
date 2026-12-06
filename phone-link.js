// Wi-Fi link to the WinEssentials phone app, for people who can't (or won't) use Google Drive on the phone.
//
// Discovery: the phone broadcasts "WINESSENTIALS?" over UDP; we answer with our HTTP port and PC name.
// Pairing (POST /pair, /pair/confirm): ECDH P-256, then a key bound to the 6-digit code shown on the PC.
// The phone proves it knows the code first, and the PC allows 5 wrong tries per code, so a device on the
// Wi-Fi can't learn the code from us; an eavesdropper never gets the key.
// ponytail: someone actively intercepting the phone during the pairing minute could still pair (needs a PAKE
// such as SPAKE2 to stop); the vault it would get is still locked by the master password.
// After pairing, each request carries an HMAC of method, path and time under the paired key.
// GET /vault: the vault file as is (already encrypted with the master password).
// POST /vault: the phone's edited vault file; merged per item, and the PC's merged file is the reply.
// GET /clip: a server-sent event stream; text or images copied on the PC are pushed down it, AES-256-GCM encrypted
// with a key derived from the paired key, and the phone puts it on its clipboard.
const http = require('http');
const dgram = require('dgram');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');

const PORT = 47321;
const HELLO = 'WINESSENTIALS?';
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest('base64');
const same = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// devices(): [{ id, name, key (Buffer), added, lastSeen }]; saveDevices(list) persists it (keys encrypted by the caller).
// mergeVault(text): merges a phone's encrypted vault into the PC's and resolves to the PC's file text (see vault-service.js).
function createPhoneLink({ vaultFile, devices, saveDevices, onChange = () => {}, port = PORT, mergeVault = async () => { throw new Error('unavailable'); } }) {
  let server = null, udp = null, pairing = null;
  const streams = new Map(); // device id -> Set of open /clip responses

  function lanAddresses() {
    return Object.values(os.networkInterfaces()).flat()
      .filter(a => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => a.address);
  }

  function start() {
    if (server) return;
    server = http.createServer((req, res) => handle(req, res).catch(() => send(res, 500, { error: 'Something went wrong on the PC.' })));
    server.on('error', () => stop());
    server.listen(port, '0.0.0.0');
    udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('message', (m, r) => { if (String(m) === HELLO) udp.send(`WINESSENTIALS ${port} ${os.hostname()}`, r.port, r.address); });
    udp.on('error', () => {});
    udp.bind(port);
  }
  function stop() {
    pairing = null;
    for (const set of streams.values()) for (const r of set) r.destroy();
    streams.clear();
    if (server) { server.close(); server = null; }
    if (udp) { try { udp.close(); } catch {} udp = null; }
  }

  function startPairing() {
    start();
    pairing = { code: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), until: Date.now() + 5 * 60000, tries: 0, pending: new Map(), paired: null };
    return state();
  }
  const cancelPairing = () => { pairing = null; };
  const live = () => pairing && Date.now() < pairing.until;

  function state() {
    return { running: !!server, addresses: lanAddresses(), listening: listening(), pairing: live() ? { code: pairing.code, until: pairing.until, paired: pairing.paired } : null,
      phones: devices().map(d => ({ id: d.id, name: d.name, added: d.added, lastSeen: d.lastSeen || 0 })) };
  }

  const send = (res, code, body, headers = {}) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(code, { 'content-type': typeof body === 'string' ? 'application/octet-stream' : 'application/json', 'cache-control': 'no-store', ...headers }).end(text);
  };
  const readBody = (req, limit = 65536, raw = false) => new Promise((ok, fail) => {
    let size = 0; const parts = [];
    req.on('data', c => { size += c.length; if (size > limit) { fail(new Error('too big')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { const t = Buffer.concat(parts).toString('utf8'); ok(raw ? t : JSON.parse(t || '{}')); } catch (e) { fail(e); } });
    req.on('error', fail);
  });

  async function handle(req, res) {
    const url = req.url.split('?')[0];
    if (req.method === 'POST' && url === '/pair') {
      if (!live()) return send(res, 403, { error: 'Click “Connect phone” in WinEssentials on the PC first.' });
      const b = await readBody(req);
      const phonePub = crypto.createPublicKey({ key: Buffer.from(String(b.pub), 'base64'), format: 'der', type: 'spki' });
      const mine = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const pub = mine.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
      const shared = crypto.diffieHellman({ privateKey: mine.privateKey, publicKey: phonePub });
      const key = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.from(pairing.code), 'winessentials-pair', 32));
      const id = crypto.randomUUID();
      if (pairing.pending.size > 20) pairing.pending.clear();
      pairing.pending.set(id, { key, name: String(b.name || 'Phone').slice(0, 60), transcript: `${b.pub}|${pub}|${id}` });
      return send(res, 200, { pub, id });
    }
    if (req.method === 'POST' && url === '/pair/confirm') {
      const b = await readBody(req);
      const p = live() && pairing.pending.get(String(b.id));
      if (!p) return send(res, 403, { error: 'Pairing expired. Click “Connect phone” on the PC again.' });
      if (!same(b.proof, hmac(p.key, 'phone|' + p.transcript))) {
        if (++pairing.tries >= 5) pairing = null; // too many wrong codes: make the user start over
        return send(res, 403, { error: 'Wrong code.' });
      }
      saveDevices([...devices(), { id: String(b.id), name: p.name, key: p.key, added: Date.now(), lastSeen: Date.now() }]);
      pairing.paired = p.name;
      pairing.pending.clear();
      pairing.until = Math.min(pairing.until, Date.now() + 15000); // keep showing "connected" briefly, then close
      onChange();
      return send(res, 200, { proof: hmac(p.key, 'pc|' + p.transcript), pc: os.hostname() });
    }
    if ((req.method === 'GET' && (url === '/vault' || url === '/clip')) || (req.method === 'POST' && url === '/vault')) {
      const d = devices().find(x => x.id === req.headers['x-device']);
      const t = +req.headers['x-time'];
      if (!d || !(Math.abs(Date.now() - t) < 120000) || !same(req.headers['x-auth'], hmac(d.key, `${req.method} ${url} ${t}`))) {
        return send(res, 401, { error: 'This phone isn’t connected to the PC anymore. Connect it again.' });
      }
      d.lastSeen = Date.now();
      saveDevices(devices().map(x => (x.id === d.id ? d : x)));
      onChange();
      if (url === '/clip') {
        req.socket.setKeepAlive(true, 30000);
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(': connected\n\n');
        const set = streams.get(d.id) || new Set();
        streams.set(d.id, set);
        set.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 25000); // lets the phone notice a dead link
        res.on('close', () => { clearInterval(ping); set.delete(res); });
        return;
      }
      if (req.method === 'POST') { // the phone's edits
        try {
          const merged = await mergeVault(await readBody(req, 50 * 1024 * 1024, true));
          return send(res, 200, merged, { 'content-type': 'application/json' });
        } catch (e) { return send(res, e.status || 500, { error: e.message }); }
      }
      if (!fs.existsSync(vaultFile)) return send(res, 404, { error: 'There’s no password vault on the PC yet.' });
      const text = fs.readFileSync(vaultFile, 'utf8');
      const etag = '"' + crypto.createHash('sha256').update(text).digest('base64') + '"';
      if (req.headers['if-none-match'] === etag) return res.writeHead(304, { etag }).end();
      return send(res, 200, text, { etag, 'content-type': 'application/json' });
    }
    send(res, 404, { error: 'Not found' });
  }

  function remove(id) {
    for (const r of streams.get(id) || []) r.destroy();
    streams.delete(id);
    saveDevices(devices().filter(d => d.id !== id));
    onChange();
  }

  /** Sends copied text, or a PNG image (Buffer), to every phone listening right now. Phones that are away miss it (no stale pastes later). */
  function pushClip(text, png) {
    if (!streams.size || (png ? png.length > 12e6 : !text || text.length > 100000)) return 0;
    const payload = JSON.stringify(png ? { img: png.toString('base64'), at: Date.now() } : { t: text, at: Date.now() });
    let sent = 0;
    for (const d of devices()) {
      const set = streams.get(d.id);
      if (!set || !set.size) continue;
      const key = Buffer.from(crypto.hkdfSync('sha256', d.key, Buffer.alloc(0), 'winessentials-clip', 32));
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([c.update(payload, 'utf8'), c.final(), c.getAuthTag()]);
      const line = `data: ${iv.toString('base64')}.${body.toString('base64')}\n\n`;
      for (const r of set) { r.write(line); sent++; }
    }
    return sent;
  }
  const listening = () => [...streams.values()].reduce((n, s) => n + s.size, 0);

  return { start, stop, startPairing, cancelPairing, state, remove, pushClip, PORT: port };
}

module.exports = { createPhoneLink };
