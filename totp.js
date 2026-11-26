// TOTP (RFC 6238) on Node's crypto HMAC. Accepts a base32 secret or an otpauth:// URI
// (as encoded in the QR codes sites show), with its algorithm / digits / period.
const crypto = require('crypto');

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(s) {
  const clean = String(s).toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
  if (!clean || /[^A-Z2-7]/.test(clean)) throw new Error('That isn’t a valid authenticator key.');
  let bits = '';
  for (const c of clean) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function parse(input) {
  const s = String(input || '').trim();
  if (!s) throw new Error('No authenticator key.');
  if (/^otpauth:\/\//i.test(s)) {
    const u = new URL(s);
    if (u.host.toLowerCase() !== 'totp') throw new Error('Only time-based (TOTP) codes are supported.');
    const p = u.searchParams;
    const algorithm = (p.get('algorithm') || 'SHA1').toUpperCase();
    if (!['SHA1', 'SHA256', 'SHA512'].includes(algorithm)) throw new Error('Unsupported algorithm ' + algorithm + '.');
    const digits = +(p.get('digits') || 6), period = +(p.get('period') || 30);
    if (![6, 7, 8].includes(digits) || !(period >= 10 && period <= 120)) throw new Error('Unsupported code settings.');
    return { key: base32(p.get('secret') || ''), algorithm, digits, period };
  }
  return { key: base32(s), algorithm: 'SHA1', digits: 6, period: 30 };
}

function code(input, now = Date.now()) {
  const { key, algorithm, digits, period } = parse(input);
  const counter = Math.floor(now / 1000 / period);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac(algorithm.toLowerCase(), key).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return { code: String(bin % 10 ** digits).padStart(digits, '0'), period, remaining: period - (Math.floor(now / 1000) % period) };
}

module.exports = { code, parse };
