// node vault.test.js — checks the vault's encryption, wrong-password handling, tamper detection and generator.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { Vault, generate } = require('./vault');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-test-'));
  const file = path.join(dir, 'vault.json');
  try {
    const v = new Vault(file);
    await v.create('correct horse battery');
    v.data.items.push({ id: '1', title: 'Example', username: 'me@example.com', password: 'S3cret!pw' });
    v.save();

    const raw = fs.readFileSync(file, 'utf8');
    assert(!raw.includes('S3cret') && !raw.includes('me@example.com') && !raw.includes('Example'), 'nothing readable on disk');

    await assert.rejects(new Vault(file).unlock('wrong password'), /Wrong master password/);

    const w = new Vault(file);
    await w.unlock('correct horse battery');
    assert.strictEqual(w.data.items[0].password, 'S3cret!pw', 'round-trips');

    await assert.rejects(w.create('x'), /already exists/);

    const f = JSON.parse(raw);
    const bytes = Buffer.from(f.data, 'base64'); bytes[0] ^= 1; f.data = bytes.toString('base64');
    fs.writeFileSync(file + '.tampered', JSON.stringify(f));
    await assert.rejects(new Vault(file + '.tampered').unlock('correct horse battery'), /Wrong master password/, 'tampering detected');

    await assert.rejects(w.changePassword('nope', 'new pass 123'), /Current master password is wrong/);
    await w.changePassword('correct horse battery', 'new pass 123');
    await assert.rejects(new Vault(file).unlock('correct horse battery'), /Wrong master password/);
    const z = new Vault(file); await z.unlock('new pass 123');
    assert.strictEqual(z.data.items[0].username, 'me@example.com', 'data survives password change');
    assert(fs.existsSync(file + '.bak'), 'backup kept');

    z.lock();
    assert.throws(() => z.save(), /locked/);

    for (const [opts, len] of [[{}, 20], [{ length: 8, symbols: false }, 8], [{ length: 64 }, 64]]) {
      const p = generate(opts);
      assert.strictEqual(p.length, len);
      assert(/[a-z]/.test(p) && /[A-Z]/.test(p) && /[2-9]/.test(p), 'has lower/upper/digit: ' + p);
      assert.strictEqual(/[!@#$%^&*\-_=+?]/.test(p), opts.symbols !== false, 'symbols match option: ' + p);
    }
    assert.notStrictEqual(generate(), generate());
    console.log('vault tests passed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
