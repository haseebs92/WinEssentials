// Password vault file: master password -> scrypt -> 256-bit key -> AES-256-GCM over the whole vault.
// Node's built-in crypto (OpenSSL) does all the cryptography; nothing here is hand-rolled.
//
// Format v2: { v: 2, kdf: { alg, N, r, p, salt }, iv, tag, data }. The header ({ v, kdf }) is bound to the
// ciphertext as GCM additional authenticated data, so changing the salt or KDF parameters is detected
// like any other tampering. v1 files (no AAD) are still read and are rewritten as v2 on the next save.
// The key only lives in the main process and is dropped on lock.
const crypto = require('crypto');
const fs = require('fs');

const VERSION = 2;
const KDF = { alg: 'scrypt', N: 2 ** 17, r: 8, p: 1 }; // ~0.3s and 128 MB per guess; OWASP minimum for scrypt
const derive = (pw, salt, k) => new Promise((res, rej) =>
  crypto.scrypt(String(pw).normalize('NFKC'), salt, 32, { N: k.N, r: k.r, p: k.p, maxmem: 256 * 1024 * 1024 },
    (e, key) => (e ? rej(e) : res(key))));
const header = (v, kdf, salt) => ({ v, kdf: { alg: 'scrypt', N: kdf.N, r: kdf.r, p: kdf.p, salt: salt.toString('base64') } });
const aad = h => Buffer.from(JSON.stringify(h), 'utf8');

function writeDurable(file, text) { // write + fsync, so a crash or power loss can't leave a half-written vault
  const fd = fs.openSync(file, 'w');
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

class Vault {
  constructor(file) { this.file = file; this.key = null; this.data = null; }

  exists() { return fs.existsSync(this.file); }
  get unlocked() { return !!this.key; }

  async create(pw, data = { items: [] }) {
    if (this.exists()) throw new Error('A vault already exists.');
    this.salt = crypto.randomBytes(16);
    this.kdf = KDF;
    this.key = await derive(pw, this.salt, KDF);
    this.data = data;
    this.save();
  }

  async unlock(pw) {
    let f;
    try { f = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { throw new Error('The vault file is damaged or unreadable.'); }
    const o = await this.open(f, pw);
    this.data = o.data; this.key = o.key; this.salt = o.salt; this.kdf = o.kdf;
    this.fileVersion = f.v;
  }

  // Decrypt a vault file object (this one, a backup, or the Google Drive copy). With no password it
  // reuses the unlocked key, which only works when the file shares this vault's salt and KDF settings.
  async open(f, pw) {
    if (!f || !f.kdf || !(f.v === 1 || f.v === VERSION)) throw new Error('This vault was made by a newer version. Update the app.');
    const salt = Buffer.from(f.kdf.salt, 'base64');
    const kdf = { N: f.kdf.N, r: f.kdf.r, p: f.kdf.p };
    if (!(kdf.N >= 2 ** 14 && kdf.N <= 2 ** 20 && kdf.r >= 8 && kdf.r <= 32 && kdf.p >= 1 && kdf.p <= 4)) {
      throw new Error('The vault file is damaged or has been tampered with.'); // refuse weakened or absurd KDF settings
    }
    let key;
    if (pw != null) key = await derive(pw, salt, kdf);
    else if (this.key && this.salt.equals(salt) && this.kdf.N === kdf.N && this.kdf.r === kdf.r && this.kdf.p === kdf.p) key = this.key;
    else throw Object.assign(new Error('That vault uses a different master password.'), { needPassword: true });
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(f.iv, 'base64'));
      if (f.v >= 2) d.setAAD(aad(header(f.v, kdf, salt)));
      d.setAuthTag(Buffer.from(f.tag, 'base64'));
      return { data: JSON.parse(Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8')), key, salt, kdf };
    } catch { throw Object.assign(new Error('Wrong master password.'), { needPassword: pw == null }); }
  }

  // Switch to another file's key (the master password was changed on another device). Call save() after.
  adopt({ key, salt, kdf }) { this.key = key; this.salt = salt; this.kdf = kdf; }

  // ponytail: JS strings can't be wiped from memory; locking drops every reference so GC can reclaim them.
  lock() { this.key = null; this.data = null; }

  // Fresh IV every save; durable write to .tmp then atomic rename. The previous file is kept as .bak.
  save() {
    if (!this.key) throw new Error('Vault is locked.');
    const h = header(VERSION, this.kdf, this.salt);
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(aad(h));
    const data = Buffer.concat([c.update(JSON.stringify(this.data), 'utf8'), c.final()]);
    writeDurable(this.file + '.tmp', JSON.stringify({ ...h, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }));
    if (this.exists()) fs.copyFileSync(this.file, this.file + '.bak');
    fs.renameSync(this.file + '.tmp', this.file);
    this.fileVersion = VERSION;
    if (this.onSave) this.onSave();
  }

  async verify(pw) {
    if (!this.key) return false;
    return crypto.timingSafeEqual(await derive(pw, this.salt, this.kdf), this.key);
  }

  async changePassword(oldPw, newPw) {
    if (!(await this.verify(oldPw))) throw new Error('Current master password is wrong.');
    this.salt = crypto.randomBytes(16);
    this.kdf = KDF;
    this.key = await derive(newPw, this.salt, KDF);
    this.save();
    // The .bak is still encrypted with the OLD password; if that password leaked, the backup would too.
    fs.rmSync(this.file + '.bak', { force: true });
  }
}

const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz', upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', digits: '0123456789', symbols: '!@#$%^&*-_=+?.:;~',
};
const AMBIGUOUS = /[Il1O0o|`'"]/g;

// Unbiased (crypto.randomInt) password with at least one character from each chosen set.
function generate({ length = 20, lower = true, upper = true, digits = true, symbols = true, avoidAmbiguous = true } = {}) {
  let sets = Object.entries({ lower, upper, digits, symbols }).filter(([, on]) => on).map(([k]) => SETS[k]);
  if (!sets.length) sets = [SETS.lower];
  if (avoidAmbiguous) sets = sets.map(s => s.replace(AMBIGUOUS, ''));
  length = Math.max(Math.max(4, sets.length), Math.min(128, length | 0));
  const all = sets.join('');
  const chars = sets.map(s => s[crypto.randomInt(s.length)]);
  while (chars.length < length) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

module.exports = { Vault, generate, VERSION };
