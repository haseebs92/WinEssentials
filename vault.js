// Password vault: master password -> scrypt -> 256-bit key -> AES-256-GCM over the whole vault.
// The key only ever lives in the main process and is dropped on lock. GCM's auth tag doubles as the
// "wrong password" check, and also catches a tampered or corrupted file.
const crypto = require('crypto');
const fs = require('fs');

const KDF = { N: 2 ** 17, r: 8, p: 1 }; // ~0.3s per guess on a desktop CPU, 128 MB of memory
const derive = (pw, salt, k) => new Promise((res, rej) =>
  crypto.scrypt(pw.normalize('NFKC'), salt, 32, { N: k.N, r: k.r, p: k.p, maxmem: 256 * 1024 * 1024 },
    (e, key) => (e ? rej(e) : res(key))));

class Vault {
  constructor(file) { this.file = file; this.key = null; this.data = null; }

  exists() { return fs.existsSync(this.file); }
  get unlocked() { return !!this.key; }

  async create(pw) {
    if (this.exists()) throw new Error('A vault already exists.');
    this.salt = crypto.randomBytes(16);
    this.kdf = KDF;
    this.key = await derive(pw, this.salt, KDF);
    this.data = { items: [] };
    this.save();
  }

  async unlock(pw) {
    let f;
    try { f = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { throw new Error('The vault file is damaged.'); }
    const salt = Buffer.from(f.kdf.salt, 'base64');
    const key = await derive(pw, salt, f.kdf);
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(f.iv, 'base64'));
      d.setAuthTag(Buffer.from(f.tag, 'base64'));
      this.data = JSON.parse(Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8'));
    } catch { throw new Error('Wrong master password.'); }
    this.key = key; this.salt = salt; this.kdf = { N: f.kdf.N, r: f.kdf.r, p: f.kdf.p };
  }

  // ponytail: JS strings can't be wiped from memory; locking drops every reference so GC can reclaim them.
  lock() { this.key = null; this.data = null; }

  // Fresh IV on every save; write to .tmp then rename so a crash mid-write can't destroy the vault.
  // The previous version is kept as .bak.
  save() {
    if (!this.key) throw new Error('Vault is locked.');
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([c.update(JSON.stringify(this.data), 'utf8'), c.final()]);
    const out = { v: 1, kdf: { ...this.kdf, salt: this.salt.toString('base64') },
      iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(out));
    if (this.exists()) fs.copyFileSync(this.file, this.file + '.bak');
    fs.renameSync(this.file + '.tmp', this.file);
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
  }
}

// Unbiased random password with at least one character from each chosen set.
function generate({ length = 20, symbols = true } = {}) {
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789'];
  if (symbols) sets.push('!@#$%^&*-_=+?');
  length = Math.max(sets.length, Math.min(128, length | 0));
  const all = sets.join('');
  const chars = sets.map(s => s[crypto.randomInt(s.length)]);
  while (chars.length < length) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

module.exports = { Vault, generate };
