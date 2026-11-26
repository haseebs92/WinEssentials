// Import / export formats. Pure functions (no Electron, no files) so they're easy to test.
const { TYPES } = require('./vault-schema');

// RFC 4180 CSV: quoted fields, "" escapes, commas and newlines inside quotes, CRLF or LF.
function parseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"' && f === '') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.some(x => x !== '')) rows.push(row);
      row = [];
    } else f += c;
  }
  row.push(f);
  if (row.some(x => x !== '')) rows.push(row);
  return rows;
}
const cell = v => { v = String(v == null ? '' : v); return /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const toCsv = rows => rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';

const hostOf = u => { try { return new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const yes = v => /^(1|true|yes|y)$/i.test(String(v).trim());
const splitTags = v => String(v || '').split(/[,;]/).map(t => t.trim()).filter(Boolean);
const customFrom = text => String(text || '').split(/\r?\n/).map(l => l.match(/^\s*([^:]+):\s*(.*)$/)).filter(Boolean)
  .map(m => ({ label: m[1].trim(), value: m[2], secret: false }));

// Each importer: header test + row -> raw item (with an optional folder name).
const FORMATS = [
  { name: 'Clipboard Panel', test: h => h.includes('type') && h.includes('title') && h.includes('password'),
    row: r => ({ type: TYPES[r.type] ? r.type : 'login', title: r.title, folder: r.folder, favorite: yes(r.favorite), tags: splitTags(r.tags), notes: r.notes,
      custom: customFrom(r.custom), ...Object.fromEntries(Object.values(TYPES).flatMap(t => t.fields).map(f => [f.key, r[f.key] || ''])) }) },
  { name: 'Bitwarden', test: h => h.includes('login_uri') || h.includes('login_password'),
    row: r => {
      const type = { login: 'login', note: 'note', card: 'card', identity: 'identity' }[(r.type || 'login').toLowerCase()] || 'login';
      return { type, title: r.name, folder: r.folder, favorite: yes(r.favorite), notes: r.notes, custom: customFrom(r.fields),
        url: String(r.login_uri || '').split(',')[0].trim(), username: r.login_username, password: r.login_password, totp: r.login_totp };
    } },
  { name: '1Password', test: h => h.includes('title') && (h.includes('website') || h.includes('url')) && h.includes('password'),
    row: r => ({ type: 'login', title: r.title, url: r.website || r.url, username: r.username, password: r.password,
      totp: r['one-time password'] || r.otpauth || '', notes: r.notes, favorite: yes(r['favorite status'] || r.favorite), tags: splitTags(r.tags) }) },
  { name: 'Chrome / Edge / Brave', test: h => h.includes('name') && h.includes('url') && h.includes('username') && h.includes('password'),
    row: r => ({ type: 'login', title: r.name, url: r.url, username: r.username, password: r.password, notes: r.note || r.notes || '' }) },
  { name: 'Firefox', test: h => h.includes('url') && h.includes('username') && h.includes('password'),
    row: r => ({ type: 'login', title: hostOf(r.url), url: r.url, username: r.username, password: r.password }) },
];

function importCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('That file has no entries.');
  const header = rows[0].map(h => h.trim().toLowerCase());
  const fmt = FORMATS.find(f => f.test(header));
  if (!fmt) throw new Error('Unrecognized CSV. Export from Chrome, Edge, Brave, Firefox, Bitwarden or 1Password as CSV.');
  const items = rows.slice(1).map(r => fmt.row(Object.fromEntries(header.map((h, i) => [h, r[i] == null ? '' : r[i]]))))
    .filter(it => it.title || it.url || it.username || it.password || it.notes)
    .map(it => ({ ...it, title: it.title || hostOf(it.url) || it.username || 'Imported item' }));
  return { format: fmt.name, items };
}

const FIELD_KEYS = [...new Set(Object.values(TYPES).flatMap(t => t.fields.map(f => f.key)))];
function exportCsv(items, folders) {
  const folderName = id => (folders.find(f => f.id === id) || {}).name || '';
  return toCsv([['type', 'title', 'folder', 'favorite', 'tags', 'notes', ...FIELD_KEYS, 'custom'],
    ...items.filter(it => !it.deletedAt).map(it => [it.type, it.title, folderName(it.folderId), it.favorite ? '1' : '', it.tags.join(', '), it.notes,
      ...FIELD_KEYS.map(k => it[k] || ''), it.custom.map(c => `${c.label}: ${c.value}`).join('\n')])]);
}

// Same login twice (import run twice, or already in the vault): skip it.
const fingerprint = it => [it.type, (it.title || '').toLowerCase(), hostOf(it.url || ''), it.username || '', it.password || '', it.number || '', it.type === 'note' ? it.notes : ''].join('\u0000');

module.exports = { parseCsv, toCsv, importCsv, exportCsv, fingerprint, hostOf };
