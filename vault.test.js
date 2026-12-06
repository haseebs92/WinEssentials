// node vault.test.js — vault crypto, file format, and the vault service rules (no Electron needed).
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs'), os = require('os'), path = require('path');
const { Vault, generate } = require('./vault');
const { createVaultService } = require('./vault-service');
const { strength, normalize, searchText } = require('./vault-schema');
const { parseCsv, importCsv } = require('./vault-io');
const totp = require('./totp');

const MASTER = 'correct horse battery staple';

// Writes a vault exactly as v1.1.0 did (no AAD, flat logins), to prove old vaults still open.
function writeV1(file, pw, data) {
  const salt = crypto.randomBytes(16), kdf = { N: 2 ** 17, r: 8, p: 1 };
  const key = crypto.scryptSync(pw.normalize('NFKC'), salt, 32, { ...kdf, maxmem: 256 * 1024 * 1024 });
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(data)), c.final()]);
  fs.writeFileSync(file, JSON.stringify({ v: 1, kdf: { ...kdf, salt: salt.toString('base64') }, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: enc.toString('base64') }));
}

// In-memory stand-in for gdrive.js; pass the same cloud object to two services to act as two PCs.
function fakeDrive(cloud = { text: null }, email = '') {
  return { cloud, configured: () => true, account: () => email, connect: async () => { email = 'me@gmail.com'; },
    disconnect: async () => { email = ''; }, download: async () => cloud.text, upload: async t => { cloud.text = t; cloud.uploads = (cloud.uploads || 0) + 1; } };
}
function service(file, dialogs = {}, drive = fakeDrive()) {
  const handlers = {}, copied = [], events = [];
  const settings = { vaultLock: 5, clipClear: 30 };
  const svc = createVaultService({ ipcMain: { handle: (n, fn) => { handlers[n] = fn; } }, shell: { openExternal: u => copied.push('open:' + u) },
    file, settings: () => settings, copySecret: v => copied.push(v), broadcast: ch => events.push(ch), dialogs, drive });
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

    // ---- TOTP ----
    await call('vault-save', { item: { type: 'login', title: 'With 2FA', totp: 'JBSWY3DPEHPK3PXP' } });
    const tf = (await call('vault-list')).items.find(i => i.title === 'With 2FA');
    assert(tf.hasTotp && !JSON.stringify(tf).includes('JBSWY3DPEHPK3PXP') && !tf.search.includes('jbswy'), 'key not in listing/search');
    const tc = await call('vault-totp', { id: tf.id });
    assert.match(tc.code, /^\d{6}$/); assert.strictEqual(tc.code, totp.code('JBSWY3DPEHPK3PXP').code);
    await call('vault-copy', { id: tf.id, field: 'totp' });
    assert.match(copied.at(-1), /^\d{6}$/, 'copying the TOTP field copies the code, not the key');
    assert.match((await call('vault-save', { item: { type: 'login', title: 'Bad 2FA', totp: 'not a key!' } })).error, /valid authenticator/);
    console.log('ok - TOTP: live code, copy gives the code, bad keys rejected, key never listed');

    // ---- CSV parsing / formats ----
    assert.deepStrictEqual(parseCsv('a,b\r\n"x, y","line1\nline2"\r\n"q""uote",\n'), [['a', 'b'], ['x, y', 'line1\nline2'], ['q"uote', '']]);
    const chrome = importCsv('name,url,username,password,note\nGitHub,https://github.com/login,octo,pw1,hi\n');
    assert.strictEqual(chrome.format, 'Chrome / Edge / Brave');
    assert.deepStrictEqual([chrome.items[0].title, chrome.items[0].password, chrome.items[0].notes], ['GitHub', 'pw1', 'hi']);
    const ff = importCsv('"url","username","password","httpRealm"\n"https://www.reddit.com","u","p",""\n');
    assert.strictEqual(ff.format, 'Firefox'); assert.strictEqual(ff.items[0].title, 'reddit.com');
    const bw = importCsv('folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nWork,1,login,Jira,,PIN: 1234,0,https://jira.example,me,pw,JBSWY3DPEHPK3PXP\n,,note,Wifi,router pw,,,,,,\n');
    assert.strictEqual(bw.format, 'Bitwarden');
    assert.deepStrictEqual([bw.items[0].folder, bw.items[0].favorite, bw.items[0].totp, bw.items[0].custom[0].label, bw.items[1].type], ['Work', true, 'JBSWY3DPEHPK3PXP', 'PIN', 'note']);
    const op = importCsv('Title,Website,Username,Password,One-time password,Favorite status,Archived status,Tags,Notes\nAmazon,amazon.com,a@b.c,pw,,true,false,shop;home,\n');
    assert.strictEqual(op.format, '1Password'); assert.deepStrictEqual(op.items[0].tags, ['shop', 'home']);
    assert.throws(() => importCsv('foo,bar\n1,2\n'), /Unrecognized/);
    console.log('ok - CSV parser and Chrome/Edge/Brave, Firefox, Bitwarden, 1Password formats');

    // ---- import / export / backup / restore through the service ----
    const csvIn = path.join(dir, 'in.csv');
    fs.writeFileSync(csvIn, 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nWork,1,login,Jira,,PIN: 1234,0,https://jira.example,me,pw,\nWork,,login,Confluence,,,0,https://wiki.example,me,pw2,\n');
    const io = service(path.join(dir, 'io.json'), { open: async () => csvIn, save: async o => path.join(dir, o.defaultPath) });
    await io.call('vault-create', { password: MASTER });
    let ir = await io.call('vault-import');
    assert.deepStrictEqual([ir.added, ir.skipped, ir.format, ir.folders.map(x => x.name).join()], [2, 0, 'Bitwarden', 'Work']);
    ir = await io.call('vault-import');
    assert.deepStrictEqual([ir.added, ir.skipped, ir.folders.length], [0, 2, 1], 're-import skips duplicates, reuses folder');

    const ex = await io.call('vault-export-csv'); // fresh vault: still inside the re-auth window
    const back = importCsv(fs.readFileSync(ex.path, 'utf8'));
    assert.strictEqual(back.format, 'Clipboard Panel');
    assert.deepStrictEqual(back.items.map(i => [i.title, i.password, i.folder]).sort(), [['Confluence', 'pw2', 'Work'], ['Jira', 'pw', 'Work']]);
    assert.strictEqual(back.items.find(i => i.title === 'Jira').custom[0].value, '1234');
    const realNow2 = Date.now; Date.now = () => realNow2() + 3 * 60 * 1000;
    assert((await io.call('vault-export-csv')).reauth, 'plain-text export needs the master password again');
    Date.now = realNow2;
    console.log('ok - import (folders, de-dup) and CSV export round-trip; export needs re-auth');

    const bk = await io.call('vault-backup');
    assert(fs.existsSync(bk.path) && !fs.readFileSync(bk.path, 'utf8').includes('Jira'), 'backup is encrypted');
    const other = service(path.join(dir, 'other.json'), { open: async () => bk.path });
    await other.call('vault-create', { password: 'another long master phrase 42' });
    await other.call('vault-save', { item: { type: 'note', title: 'Mine', notes: 'keep me' } });
    assert(!(await other.call('vault-backup-pick')).error);
    assert.match((await other.call('vault-backup-merge', { password: 'wrong one' })).error, /Wrong password for that backup/);
    await other.call('vault-backup-pick');
    let rr = await other.call('vault-backup-merge', { password: MASTER });
    assert.deepStrictEqual([rr.added, rr.updated, rr.items.length], [2, 0, 3], 'merged without deleting');
    await other.call('vault-backup-pick');
    rr = await other.call('vault-backup-merge', { password: MASTER });
    assert.deepStrictEqual([rr.added, rr.updated], [0, 0], 'restoring twice changes nothing');
    const fresh = service(path.join(dir, 'fresh.json'), { open: async () => bk.path });
    assert((await fresh.call('vault-backup-install')).restored);
    assert.strictEqual((await fresh.call('vault-unlock', { password: MASTER })).items.length, 2, 'new PC: restore then unlock with the backup password');
    assert.match((await fresh.call('vault-backup-install')).error, /already exists/);
    const junk = path.join(dir, 'junk.cpvault'); fs.writeFileSync(junk, '{"hello":1}');
    assert.match((await service(path.join(dir, 'f2.json'), { open: async () => junk }).call('vault-backup-install')).error, /WinEssentials backup/);
    console.log('ok - encrypted backup, merge restore, new-PC restore, junk files refused');

    // ---- browser autofill: site matching, pairing, relay ----
    const af = service(path.join(dir, 'af.json'));
    await af.call('vault-create', { password: MASTER });
    for (const [title, url] of [['GitHub', 'https://github.com/login'], ['GitHub work', 'gist.github.com'], ['BBC', 'https://www.bbc.co.uk'], ['Router', 'http://192.168.1.1']]) {
      await af.call('vault-save', { item: { type: 'login', title, url, username: title.toLowerCase(), password: 'pw-' + title } });
    }
    await af.call('vault-save', { item: { type: 'note', title: 'github.com note' } });
    const A = af.svc.autofill;
    const names = url => A.list(url).map(l => l.title).sort();
    assert.deepStrictEqual(names('https://github.com/session'), ['GitHub', 'GitHub work'], 'same site incl. subdomains');
    assert.deepStrictEqual(names('https://api.github.com/x'), ['GitHub', 'GitHub work']);
    assert.deepStrictEqual(names('https://github.com.evil.io/'), [], 'look-alike domain gets nothing');
    assert.deepStrictEqual(names('https://evilgithub.com/'), []);
    assert.deepStrictEqual(names('https://news.bbc.co.uk/'), ['BBC'], 'two-part TLDs (co.uk) handled');
    assert.deepStrictEqual(names('https://other.co.uk/'), [], 'co.uk is not one site');
    assert.deepStrictEqual(names('http://192.168.1.1/admin'), ['Router'], 'IP addresses match exactly');
    assert.deepStrictEqual(names('file:///C:/x.html'), [], 'non-web pages get nothing');
    assert(!JSON.stringify(A.list('https://github.com')).includes('pw-'), 'list never includes passwords');
    const gh = A.list('https://github.com')[0];
    assert.strictEqual(A.fill(gh.id, 'https://github.com/login').password, 'pw-GitHub');
    assert.throws(() => A.fill(gh.id, 'https://evil.io/'), /isn’t for this site/, 'never fills a login into another site');
    console.log('ok - autofill site matching (subdomains, look-alikes, co.uk, IPs) and per-site fill');

    const { createAutofillServer } = require('./autofill-server');
    let stored = [], asked = [];
    const T1 = crypto.randomBytes(32).toString('hex');
    const srv = createAutofillServer({ autofill: A, tokens: () => stored, saveTokens: t => { stored = t; },
      approve: async (code, browser) => { asked.push([code, browser]); return asked.length === 1; }, onUnlock: () => asked.push('unlock') });
    assert.strictEqual((await srv.handle({ token: 'short', type: 'list' })).error, 'bad-request');
    assert.strictEqual((await srv.handle({ token: T1, type: 'list', url: 'https://github.com' })).error, 'not-paired', 'unknown browser gets nothing');
    assert((await srv.handle({ token: T1, type: 'pair', browser: 'Brave<script>' })).paired);
    const hash1 = crypto.createHash('sha256').update(T1).digest('hex');
    assert.deepStrictEqual(asked[0], [(hash1.slice(0, 3) + '-' + hash1.slice(3, 6)).toUpperCase(), 'Bravescript'], 'prompt shows the token code; name sanitized');
    assert.strictEqual(stored[0].hash, hash1); assert(!JSON.stringify(stored).includes(T1), 'only the token hash is stored');
    const T2 = crypto.randomBytes(32).toString('hex');
    assert.strictEqual((await srv.handle({ token: T2, type: 'pair' })).error, 'denied', 'user said no');
    const lr = await srv.handle({ token: T1, type: 'list', url: 'https://github.com' });
    assert.deepStrictEqual([lr.status, lr.logins.length], ['unlocked', 2]);
    const fr = await srv.handle({ token: T1, type: 'fill', id: gh.id, url: 'https://github.com' });
    assert.deepStrictEqual([fr.username, fr.password, fr.site], ['github', 'pw-GitHub', 'github.com']);
    assert.strictEqual((await srv.handle({ token: T1, type: 'fill', id: gh.id, url: 'https://evil.io' })).error, 'failed');
    af.svc.lock();
    assert.deepStrictEqual(await srv.handle({ token: T1, type: 'list', url: 'https://github.com' }), { status: 'locked' }, 'locked vault: status only');
    await srv.handle({ token: T1, type: 'unlock' });
    assert.strictEqual(asked.at(-1), 'unlock');
    console.log('ok - autofill pairing (approve / deny, hashed tokens), locked vault, wrong-site fill refused');

    // "save password?" prompt: check, add, update with history, same-site + username matching, locked vault
    await af.call('vault-unlock', { password: MASTER });
    const sv = (type, url, username, password) => srv.handle({ token: T1, type, url, username, password });
    assert.strictEqual((await sv('check', 'https://www.instagram.com/accounts/login/', 'me@x.com', 'Ig#1')).kind, 'new');
    const added = await sv('save', 'https://www.instagram.com/accounts/login/', 'me@x.com', 'Ig#1');
    assert.deepStrictEqual([added.saved, added.site], ['added', 'instagram.com']);
    const ig = (await af.call('vault-get', { id: added.id })).item;
    assert.deepStrictEqual([ig.title, ig.url, ig.username, ig.password], ['instagram.com', 'https://www.instagram.com', 'me@x.com', 'Ig#1']);
    assert.strictEqual((await sv('check', 'https://instagram.com/', 'ME@x.com ', 'Ig#1')).kind, 'same', 'username match ignores case/spaces');
    assert.strictEqual((await sv('check', 'https://instagram.com/', 'me@x.com', 'Ig#2')).kind, 'update');
    assert.strictEqual((await sv('check', 'https://instagram.com/', 'other@x.com', 'Ig#1')).kind, 'new', 'another account on the same site');
    assert.strictEqual((await sv('save', 'https://instagram.com/', 'me@x.com', 'Ig#2')).saved, 'updated');
    const ig2 = (await af.call('vault-get', { id: added.id })).item;
    assert.deepStrictEqual([ig2.password, ig2.history[0].password], ['Ig#2', 'Ig#1'], 'old password kept in history');
    assert.strictEqual((await sv('check', 'https://instagram.com.evil.io/', 'me@x.com', 'Ig#2')).kind, 'new', 'look-alike site is a different site');
    assert.strictEqual((await sv('save', 'file:///C:/x.html', 'a', 'b')).error, 'failed', 'only websites');
    assert.strictEqual((await sv('save', 'https://a.com', 'a', '')).error, 'failed', 'empty password refused');
    assert(af.events.includes('vault-changed'), 'vault window refreshes');
    af.svc.lock();
    assert.deepStrictEqual(await sv('save', 'https://a.com', 'a', 'b'), { status: 'locked' }, 'locked: nothing saved');
    console.log('ok - save-login prompt: check new/same/update, add, update keeps history, locked vault');

    // native-host.js speaks the browser's framing and relays over a real named pipe
    const net = require('net'), { execFileSync } = require('child_process');
    const pipe = '\\\\.\\pipe\\cp-test-' + crypto.randomBytes(6).toString('hex');
    await af.call('vault-unlock', { password: MASTER });
    const real = createAutofillServer({ pipe, autofill: A, tokens: () => stored, saveTokens: () => {}, approve: async () => false, onUnlock: () => {} });
    real.start();
    await new Promise(r => setTimeout(r, 200));
    const frame = o => { const b = Buffer.from(JSON.stringify(o)); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); };
    const host = msg => new Promise((res, rej) => {
      const p = require('child_process').spawn(process.execPath, [path.join(__dirname, 'native-host.js'), '--pipe=' + pipe]);
      const chunks = []; p.stdout.on('data', c => chunks.push(c)); p.on('error', rej);
      p.on('close', () => { const b = Buffer.concat(chunks); res(JSON.parse(b.subarray(4, 4 + b.readUInt32LE(0)).toString())); });
      p.stdin.end(frame(msg));
    });
    const viaHost = await host({ token: T1, type: 'list', url: 'https://gist.github.com/' });
    assert.deepStrictEqual(viaHost.logins.map(l => l.title).sort(), ['GitHub', 'GitHub work']);
    assert.strictEqual((await host({ token: T2, type: 'list', url: 'https://github.com' })).error, 'not-paired');
    real.stop();
    await new Promise(r => setTimeout(r, 100));
    assert.strictEqual((await host({ token: T1, type: 'list', url: 'https://github.com' })).error, 'not-installed', 'app not listening: clear error');
    console.log('ok - native-host.js relays browser-framed messages over the pipe');

    // ---- Google Drive sync between two PCs (fake Drive) ----
    {
      const cloud = { text: null };
      const A = service(path.join(dir, 'syncA.json'), {}, fakeDrive(cloud, 'me@gmail.com'));
      await A.call('vault-create', { password: MASTER });
      const ig = (await A.call('vault-save', { item: { type: 'login', title: 'Instagram', username: 'me', password: 'Ig#pass123', url: 'instagram.com' } })).id;
      await A.call('vault-sync');
      assert(cloud.text && !cloud.text.includes('Ig#pass123') && !cloud.text.includes('Instagram'), 'only ciphertext goes to Drive');

      // new PC: restore from Drive, unlock with the same master password
      const fileB = path.join(dir, 'syncB.json');
      const B = service(fileB, {}, fakeDrive(cloud, ''));
      assert.strictEqual((await B.call('vault-drive-restore')).restored, true);
      assert.strictEqual((await B.call('vault-unlock', { password: MASTER })).items[0].title, 'Instagram');

      // edits both ways, including trash and a permanent delete
      const gm = (await B.call('vault-save', { item: { type: 'login', title: 'Gmail', password: 'Gm#pass123' } })).id;
      await B.call('vault-sync');
      await A.call('vault-trash', { id: ig });
      await A.call('vault-sync');
      let b = await B.call('vault-sync');
      assert(b.items.find(x => x.id === gm) && b.items.find(x => x.id === ig).deletedAt, 'B sees its item and the trash from A');
      assert((await A.call('vault-sync')).items.some(x => x.id === gm), 'A gets the new item from B');
      await A.call('vault-reauth', { password: MASTER });
      await A.call('vault-purge', { id: ig });
      await A.call('vault-sync');
      b = await B.call('vault-sync');
      assert(!b.items.some(x => x.id === ig), 'permanent delete propagates (tombstone)');
      const ups = cloud.uploads;
      await A.call('vault-sync'); await B.call('vault-sync');
      assert.strictEqual(cloud.uploads, ups, 'in-sync devices stop uploading');

      // the phone app: edits a copy of the file (same key) and sends it back; the PC merges it
      {
        const pv = new Vault(path.join(dir, 'phone.json'));
        fs.writeFileSync(pv.file, fs.readFileSync(path.join(dir, 'syncA.json')));
        await pv.unlock(MASTER);
        pv.data.items.push({ id: 'ph1', type: 'login', title: 'Spotify app', password: 'Sp#1', url: 'androidapp://com.spotify.music', updated: Date.now() + 5 });
        pv.save();
        const merged = JSON.parse(await A.svc.mergePhone(fs.readFileSync(pv.file, 'utf8')));
        assert(!JSON.stringify(merged).includes('Spotify'), 'reply is still encrypted');
        assert((await A.call('vault-list')).items.some(x => x.id === 'ph1'), 'PC has the phone item');
        await assert.rejects(A.svc.mergePhone('{"v":2,"kdf":{"N":131072,"r":8,"p":1,"salt":"AAAAAAAAAAAAAAAAAAAAAA=="}}'), e => e.status === 409);
      }

      // master password changed on A: B is asked for it once, then adopts it
      await A.call('vault-change', { current: MASTER, next: 'a brand new long passphrase' });
      const r = await B.call('vault-sync');
      assert(/different master password/.test(r.error));
      assert.strictEqual((await B.call('vault-sync-state')).needPassword, true);
      assert.strictEqual((await B.call('vault-sync', { password: 'wrong one entirely' })).error, 'Wrong master password.');
      assert(!(await B.call('vault-sync', { password: 'a brand new long passphrase' })).error);
      await B.call('vault-lock');
      assert(!(await B.call('vault-unlock', { password: 'a brand new long passphrase' })).error, 'B now uses the new password');
    }
    console.log('ok - Google Drive sync: restore on a new PC, two-way edits, trash/purge, password change');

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

    // phone link: pairing with the code (wrong code refused, 5 strikes), then an authenticated vault download
    {
      const crypto = require('crypto');
      const { createPhoneLink } = require('./phone-link');
      const vf = path.join(dir, 'phone-vault.json');
      fs.writeFileSync(vf, '{"v":2}');
      let list = [];
      const link = createPhoneLink({ vaultFile: vf, devices: () => list.map(x => ({ ...x })), saveDevices: l => { list = l; }, port: 47399, mergeVault: async t => 'merged:' + t }); // not 47321: the installed app may be listening there
      const url = p => 'http://127.0.0.1:' + link.PORT + p;
      const post = (p, body) => fetch(url(p), { method: 'POST', body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
      const pair = async code => {
        const me = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
        const pub = me.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
        const r = await post('/pair', { pub, name: 'Test phone' });
        if (r.status !== 200) return r;
        const shared = crypto.diffieHellman({ privateKey: me.privateKey, publicKey: crypto.createPublicKey({ key: Buffer.from(r.pub, 'base64'), format: 'der', type: 'spki' }) });
        const key = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.from(code), 'winessentials-pair', 32));
        const t = `${pub}|${r.pub}|${r.id}`;
        const c = await post('/pair/confirm', { id: r.id, proof: crypto.createHmac('sha256', key).update('phone|' + t).digest('base64') });
        if (c.status === 200) assert.strictEqual(c.proof, crypto.createHmac('sha256', key).update('pc|' + t).digest('base64'));
        return { ...c, key, id: r.id };
      };
      link.start();
      await new Promise(r => setTimeout(r, 100));
      assert.strictEqual((await pair('000000')).status, 403); // not pairing
      const { code } = link.startPairing().pairing;
      const wrong = code === '123456' ? '654321' : '123456';
      assert.strictEqual((await pair(wrong)).status, 403);
      const ok = await pair(code);
      assert.strictEqual(ok.status, 200);
      assert.strictEqual(list.length, 1);
      const get = (k, extra = {}) => { const t = Date.now(); return fetch(url('/vault'), { headers: { 'x-device': ok.id, 'x-time': String(t), 'x-auth': crypto.createHmac('sha256', k).update('GET /vault ' + t).digest('base64'), ...extra } }); };
      const r1 = await get(ok.key);
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(await r1.text(), '{"v":2}');
      assert.strictEqual((await get(ok.key, { 'if-none-match': r1.headers.get('etag') })).status, 304);
      assert.strictEqual((await get(crypto.randomBytes(32))).status, 401);
      const tp = Date.now();
      const up = await fetch(url('/vault'), { method: 'POST', body: 'PHONEFILE', headers: { 'x-device': ok.id, 'x-time': String(tp), 'x-auth': crypto.createHmac('sha256', ok.key).update('POST /vault ' + tp).digest('base64') } });
      assert.strictEqual(await up.text(), 'merged:PHONEFILE');
      const bad = await fetch(url('/vault'), { method: 'POST', body: 'x', headers: { 'x-device': ok.id, 'x-time': String(tp), 'x-auth': crypto.createHmac('sha256', ok.key).update('GET /vault ' + tp).digest('base64') } });
      assert.strictEqual(bad.status, 401, 'a GET signature does not authorize a POST');
      // shared clipboard: copied text arrives on the phone's event stream, encrypted with the clip key
      const t0c = Date.now();
      const stream = await fetch(url('/clip'), { headers: { 'x-device': ok.id, 'x-time': String(t0c), 'x-auth': crypto.createHmac('sha256', ok.key).update('GET /clip ' + t0c).digest('base64') } });
      assert.strictEqual(stream.status, 200);
      const reader = stream.body.getReader();
      await reader.read(); // ": connected"
      assert.strictEqual(link.pushClip('héllo from the PC'), 1);
      const ev = new TextDecoder().decode((await reader.read()).value).match(/^data: ([^.]+)\.(\S+)\n\n$/);
      const ck = Buffer.from(crypto.hkdfSync('sha256', ok.key, Buffer.alloc(0), 'winessentials-clip', 32));
      const raw = Buffer.from(ev[2], 'base64');
      const dc = crypto.createDecipheriv('aes-256-gcm', ck, Buffer.from(ev[1], 'base64'));
      dc.setAuthTag(raw.subarray(raw.length - 16));
      assert.strictEqual(JSON.parse(Buffer.concat([dc.update(raw.subarray(0, raw.length - 16)), dc.final()]).toString()).t, 'héllo from the PC');
      assert.strictEqual(link.pushClip('', Buffer.from('PNGDATA')), 1);
      const ev2 = new TextDecoder().decode((await reader.read()).value).match(/^data: ([^.]+)\.(\S+)\n\n$/);
      const raw2 = Buffer.from(ev2[2], 'base64');
      const dc2 = crypto.createDecipheriv('aes-256-gcm', ck, Buffer.from(ev2[1], 'base64'));
      dc2.setAuthTag(raw2.subarray(raw2.length - 16));
      assert.strictEqual(JSON.parse(Buffer.concat([dc2.update(raw2.subarray(0, raw2.length - 16)), dc2.final()]).toString()).img, Buffer.from('PNGDATA').toString('base64'));
      await reader.cancel();
      link.startPairing();
      for (let i = 0; i < 5; i++) await pair(wrong);
      assert.strictEqual(link.state().pairing, null); // five wrong codes end the pairing
      link.stop();
      console.log('ok - phone link pairing and vault download');
    }

    // ---- Tidy names: the site's own name, only when it matches the domain ----
    {
      const { pickName, plainName } = require('./vault-service');
      assert.strictEqual(pickName('<title>Riot Games | Home</title>', 'accounts.riotgames.com'), 'Riot Games');
      assert.strictEqual(pickName('<meta content="Epic Games" property="og:site_name"><title>Sign in</title>', 'accounts.epicgames.com'), 'Epic Games');
      assert.strictEqual(pickName('<title>Code Avengers: Learn to code</title>', 'account.codeavengers.com'), 'Code Avengers');
      assert.strictEqual(pickName('<title>Samsung pk | Mobile</title>', 'account.samsung.com'), 'Samsung');
      assert.strictEqual(pickName('<title>Sign in - Account</title>', 'account.samsung.com'), '');
      assert.strictEqual(plainName('www.daraz.com.pk'), 'Daraz');
      console.log('ok - tidy names');
    }

    console.log(`vault tests passed (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  process.exit(0); // the service's auto-lock timers would otherwise keep node alive
})().catch(e => { console.error(e); process.exit(1); });
