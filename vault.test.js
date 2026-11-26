// node vault.test.js — vault crypto, file format, and the vault service rules (no Electron needed).
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs'), os = require('os'), path = require('path');
const { Vault, generate } = require('./vault');
const { createVaultService } = require('./vault-service');
const { strength, normalize, searchText } = require('./vault-schema');

const MASTER = 'correct horse battery staple';

// Writes a vault exactly as v1.1.0 did (no AAD, flat logins), to prove old vaults still open.
function writeV1(file, pw, data) {
  const salt = crypto.randomBytes(16), kdf = { N: 2 ** 17, r: 8, p: 1 };
  const key = crypto.scryptSync(pw.normalize('NFKC'), salt, 32, { ...kdf, maxmem: 256 * 1024 * 1024 });
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(data)), c.final()]);
  fs.writeFileSync(file, JSON.stringify({ v: 1, kdf: { ...kdf, salt: salt.toString('base64') }, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: enc.toString('base64') }));
}

function service(file) {
  const handlers = {}, copied = [], events = [];
  const settings = { vaultLock: 5, clipClear: 30 };
  const svc = createVaultService({ ipcMain: { handle: (n, fn) => { handlers[n] = fn; } }, shell: { openExternal: u => copied.push('open:' + u) },
    file, settings: () => settings, copySecret: v => copied.push(v), broadcast: ch => events.push(ch) });
  const call = (n, arg) => handlers[n](null, arg);
  return { svc, call, copied, events };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-test-'));
  const file = path.join(dir, 'vault.json');
  const t0 = Date.now();
  try {
    // ---- crypto + format ----
    const v = new Vault(file);
    await v.create(MASTER);
    v.data.items.push({ id: '1', title: 'Example', username: 'me@example.com', password: 'S3cret!pw' });
    v.save();
    const raw = fs.readFileSync(file, 'utf8');
    assert.strictEqual(JSON.parse(raw).v, 2);
    assert(!/S3cret|me@example\.com|Example/.test(raw), 'nothing readable on disk');
    await assert.rejects(new Vault(file).unlock('wrong password'), /Wrong master password/);
    const w = new Vault(file); await w.unlock(MASTER);
    assert.strictEqual(w.data.items[0].password, 'S3cret!pw');
    await assert.rejects(w.create('x'), /already exists/);

    const f = JSON.parse(raw);
    const bytes = Buffer.from(f.data, 'base64'); bytes[0] ^= 1;
    fs.writeFileSync(file + '.t1', JSON.stringify({ ...f, data: bytes.toString('base64') }));
    await assert.rejects(new Vault(file + '.t1').unlock(MASTER), /Wrong master password/, 'ciphertext tampering detected');
    fs.writeFileSync(file + '.t2', JSON.stringify({ ...f, kdf: { ...f.kdf, N: 2 ** 16 } }));
    await assert.rejects(new Vault(file + '.t2').unlock(MASTER), /Wrong master password/, 'header tampering detected (AAD)');
    fs.writeFileSync(file + '.t3', JSON.stringify({ ...f, kdf: { ...f.kdf, N: 2 } }));
    await assert.rejects(new Vault(file + '.t3').unlock(MASTER), /tampered/, 'weakened KDF refused');
    fs.writeFileSync(file + '.t4', '{not json');
    await assert.rejects(new Vault(file + '.t4').unlock(MASTER), /damaged/);
    console.log('ok - v2 format: encrypted, wrong password / ciphertext / header tampering / weak KDF all rejected');

    w.save();
    assert(fs.existsSync(file + '.bak'));
    await assert.rejects(w.changePassword('nope', 'new pass 123'), /Current master password is wrong/);
    await w.changePassword(MASTER, 'a whole new passphrase');
    assert(!fs.existsSync(file + '.bak'), 'backup encrypted with the old password is removed');
    await assert.rejects(new Vault(file).unlock(MASTER), /Wrong master password/);
    const z = new Vault(file); await z.unlock('a whole new passphrase');
    assert.strictEqual(z.data.items[0].username, 'me@example.com');
    z.lock(); assert.throws(() => z.save(), /locked/);
    console.log('ok - change password: data kept, old password stops working, old-password backup deleted');

    // ---- v1 -> v2 migration through the service ----
    const f1 = path.join(dir, 'v1.json');
    writeV1(f1, MASTER, { items: [{ id: 'a', title: 'Legacy', username: 'old@user', password: 'Legacy#1', url: 'legacy.example', notes: 'n', favorite: true, created: 1, updated: 2 }] });
    const L = service(f1);
    const lst = await L.call('vault-unlock', { password: MASTER });
    assert.strictEqual(lst.items.length, 1);
    assert.deepStrictEqual([lst.items[0].type, lst.items[0].title, lst.items[0].favorite, lst.items[0].username], ['login', 'Legacy', true, 'old@user']);
    assert.strictEqual(JSON.parse(fs.readFileSync(f1, 'utf8')).v, 2, 'rewritten as v2');
    const full = (await L.call('vault-get', { id: 'a' })).item;
    assert.deepStrictEqual([full.password, full.url, full.notes], ['Legacy#1', 'legacy.example', 'n']);
    console.log('ok - v1 vault opens, migrates to v2 and keeps every field');

    // ---- service rules ----
    const f2 = path.join(dir, 's.json');
    const { svc, call, copied, events } = service(f2);
    assert.match((await call('vault-create', { password: 'short' })).error, /at least 10/);
    assert.match((await call('vault-create', { password: 'password123' })).error, /too easy/);
    assert.ok(!(await call('vault-create', { password: MASTER })).error);

    let r = await call('vault-save', { item: { type: 'login', title: 'GitHub', username: 'dev', password: 'First#Pass1', url: 'github.com', tags: ['Work', 'work', ' dev '] } });
    const gid = r.id;
    assert.deepStrictEqual(r.items[0].tags, ['work', 'dev'], 'tags trimmed, lower-cased, de-duplicated');
    assert(!JSON.stringify(r).includes('First#Pass1'), 'listing never carries passwords');
    assert(!r.items[0].search.includes('first#pass1'), 'passwords are not searchable');
    r = await call('vault-save', { item: { ...(await call('vault-get', { id: gid })).item, password: 'Second#Pass2' } });
    r = await call('vault-save', { item: { ...(await call('vault-get', { id: gid })).item, password: 'Third#Pass3' } });
    const g = (await call('vault-get', { id: gid })).item;
    assert.deepStrictEqual(g.history.map(h => h.password), ['Second#Pass2', 'First#Pass1'], 'password history, newest first');
    const forged = await call('vault-save', { item: { ...g, history: [], created: 1 } });
    const g2 = (await call('vault-get', { id: gid })).item;
    assert.strictEqual(g2.history.length, 2, 'UI cannot rewrite history'); assert.notStrictEqual(g2.created, 1);
    console.log('ok - logins: save, password history, tags normalized, secrets kept out of listings/search');

    r = await call('vault-save', { item: { type: 'card', title: 'Visa', cardholder: 'A B', number: '4111 1111 1111 1234', cvv: '123', expiry: '12/29' } });
    const card = r.items.find(i => i.type === 'card');
    assert.strictEqual(card.subtitle, '•••• 1234');
    assert(!card.search.includes('4111') && !card.search.includes('123 '), 'card number / cvv not searchable');
    r = await call('vault-save', { item: { type: 'note', title: 'Wi-Fi', notes: 'router pw: xyz' } });
    assert(!r.items.find(i => i.type === 'note').search.includes('xyz'), 'note body not in search index');
    r = await call('vault-save', { item: { type: 'identity', title: 'Me', fullName: 'Test Person', email: 't@e.st' } });
    assert.match((await call('vault-save', { item: { type: 'note', title: '  ' } })).error, /name/);
    console.log('ok - cards, secure notes, identities');

    r = await call('vault-folder-save', { name: 'Banking' });
    const fid = r.folders[0].id;
    assert.match((await call('vault-folder-save', { name: 'banking' })).error, /already exists/);
    await call('vault-save', { item: { ...(await call('vault-get', { id: card.id })).item, folderId: fid } });
    r = await call('vault-folder-delete', { id: fid });
    assert.strictEqual(r.items.find(i => i.id === card.id).folderId, null, 'deleting a folder keeps its items');
    assert.strictEqual((await call('vault-save', { item: { type: 'note', title: 'X', folderId: 'nope' } })).items.find(i => i.title === 'X').folderId, null, 'unknown folder ignored');
    console.log('ok - folders');

    await call('vault-copy', { id: gid, field: 'password' });
    assert.strictEqual(copied.at(-1), 'Third#Pass3');
    await call('vault-copy', { id: gid, historyIndex: 1 });
    assert.strictEqual(copied.at(-1), 'First#Pass1');
    assert.match((await call('vault-copy', { id: gid, field: 'notes' })).error, /Nothing to copy/, 'only declared fields can be copied');
    r = await call('vault-open', { id: gid });
    assert.strictEqual(copied.at(-1), 'open:https://github.com');
    assert(r.items.find(i => i.id === gid).lastUsed > 0, 'recently used tracked');
    await call('vault-save', { item: { type: 'login', title: 'Evil', url: 'javascript:alert(1)' } });
    const evil = (await call('vault-list')).items.find(i => i.title === 'Evil');
    assert.match((await call('vault-open', { id: evil.id })).error, /No website/, 'only http(s) links open');
    console.log('ok - copy (fields, history) and open website (http/https only)');

    r = await call('vault-trash', { id: gid });
    assert(r.items.find(i => i.id === gid).deletedAt > 0);
    r = await call('vault-restore', { id: gid });
    assert.strictEqual(r.items.find(i => i.id === gid).deletedAt, 0);
    await call('vault-trash', { id: evil.id });
    svc.lock();
    assert.deepStrictEqual(events, ['vault-locked']);
    assert.match((await call('vault-list')).error, /locked/);
    await call('vault-unlock', { password: MASTER });
    // reauth window from unlock is 2 minutes; simulate it expiring
    const realNow = Date.now; Date.now = () => realNow() + 3 * 60 * 1000;
    const pr = await call('vault-purge', { id: evil.id });
    assert(pr.reauth && /Confirm/.test(pr.error), 'permanent delete needs the master password again');
    assert.match((await call('vault-reauth', { password: 'nope' })).error, /Wrong/);
    await call('vault-reauth', { password: MASTER });
    r = await call('vault-purge', { id: evil.id });
    Date.now = realNow;
    assert(!r.items.some(i => i.id === evil.id));
    assert.match((await call('vault-purge', { id: gid })).error, /trash first/);
    console.log('ok - trash, restore, lock, re-auth before permanent delete');

    svc.lock();
    for (let i = 0; i < 3; i++) await call('vault-unlock', { password: 'bad guess' });
    assert.match((await call('vault-unlock', { password: MASTER })).error, /Too many attempts/, 'throttled after repeated failures');
    await new Promise(res => setTimeout(res, 1100));
    assert.ok(!(await call('vault-unlock', { password: MASTER })).error);
    console.log('ok - unlock throttling');

    const old = Date.now() - 31 * 864e5;
    await call('vault-save', { item: { type: 'note', title: 'Ancient' } });
    const anc = (await call('vault-list')).items.find(i => i.title === 'Ancient');
    await call('vault-trash', { id: anc.id });
    const vf = new Vault(f2); await vf.unlock(MASTER); vf.data.items.find(i => i.id === anc.id).deletedAt = old; vf.save();
    svc.lock(); r = await call('vault-unlock', { password: MASTER });
    assert(!r.items.some(i => i.id === anc.id), 'trash older than 30 days purged on unlock');
    console.log('ok - trash auto-empties after 30 days');

    // ---- generator & strength ----
    for (const [opts, len, re] of [[{}, 20, /^[^l1IO0o]+$/], [{ length: 8, symbols: false }, 8, /^[A-Za-z0-9]+$/], [{ length: 64, avoidAmbiguous: false }, 64, /./],
      [{ lower: false, upper: false, symbols: false, length: 6 }, 6, /^\d+$/]]) {
      const p = generate(opts);
      assert.strictEqual(p.length, len); assert.match(p, re, JSON.stringify(opts) + ' -> ' + p);
    }
    assert.notStrictEqual(generate(), generate());
    assert.strictEqual(strength('password1').score, 0);
    assert.strictEqual(strength('P@ssw0rd2024').score <= 1, true);
    assert(strength('correct horse battery staple').score >= 3);
    assert(strength(generate({ length: 20 })).score >= 3);
    assert.deepStrictEqual(normalize({ type: 'bogus', title: 'x' }).type, 'login');
    assert(!searchText(normalize({ type: 'login', title: 't', password: 'zzsecret' })).includes('zzsecret'));
    console.log('ok - generator options and strength scoring');

    console.log(`vault tests passed (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  process.exit(0); // the service's auto-lock timers would otherwise keep node alive
})().catch(e => { console.error(e); process.exit(1); });
