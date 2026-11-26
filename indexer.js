// Worker thread: Everything-style instant search. Every file/folder name lives in an in-memory Map,
// so a query is a plain substring scan (~20-50ms for 500k names) instead of a Windows Search query.
// The index is cached to disk (instant on next launch), re-crawled in the background, and kept fresh
// with fs.watch (ReadDirectoryChangesW) on each drive.
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');

// System / app-internal folders: huge, noisy, and nobody searches them. Apps come from the Start menu instead.
const SKIP = new Set(['windows', 'programdata', 'program files', 'program files (x86)', 'appdata', 'node_modules',
  '.git', 'system volume information', 'recovery', 'perflogs', 'msocache', 'config.msi', '$recycle.bin']);
const skipName = n => SKIP.has(n.toLowerCase()) || n[0] === '$' || n[0] === '.'; // dot-folders = tool caches
const skipPath = p => p.split('\\').some(skipName);
const nameOf = p => path.basename(p.endsWith('\\') ? p.slice(0, -1) : p).toLowerCase(); // dirs end with '\'

let idx = new Map(); // full path -> lowercase name
let ready = false;

// ponytail: every lettered drive gets crawled, including network/USB; filter by drive type if that gets slow.
const drives = () => [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(l => l + ':\\').filter(d => fs.existsSync(d));

try {
  for (const p of fs.readFileSync(workerData.cacheFile, 'utf8').split('\n')) if (p) idx.set(p, nameOf(p));
  ready = idx.size > 0;
} catch {}

async function crawl() {
  const next = new Map(), queue = drives();
  let active = 0;
  const work = async () => {
    while (queue.length || active) {
      if (!queue.length) { await new Promise(r => setTimeout(r, 5)); continue; }
      const dir = queue.pop();
      active++;
      try {
        for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
          if (skipName(e.name)) continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) { next.set(full + '\\', e.name.toLowerCase()); queue.push(full); }
          else if (e.isFile()) next.set(full, e.name.toLowerCase()); // symlinks/junctions skipped: no loops
        }
      } catch {} finally { active--; }
    }
  };
  await Promise.all(Array.from({ length: 24 }, work));
  idx = next;
  ready = true;
  fs.writeFile(workerData.cacheFile, [...idx.keys()].join('\n'), () => {});
}

// Live updates: collect changed paths, then stat them in one batch.
const pending = new Set();
for (const d of drives()) {
  try { fs.watch(d, { recursive: true }, (_ev, f) => { if (f) pending.add(path.join(d, f)); }); } catch {}
}
setInterval(() => {
  for (const p of pending) {
    if (skipPath(p)) continue;
    fs.stat(p, (err, st) => {
      if (err) { idx.delete(p); idx.delete(p + '\\'); }
      else idx.set(st.isDirectory() ? p + '\\' : p, path.basename(p).toLowerCase());
    });
  }
  pending.clear();
}, 1000);

function search(q, limit) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const t0 = terms[0], buckets = [[], [], [], []];
  for (const [p, n] of idx) {
    if (!terms.every(t => n.includes(t))) continue;
    const i = n.indexOf(t0);
    buckets[n === t0 || n.startsWith(t0 + '.') ? 0 : i === 0 ? 1 : /[\s._\-(]/.test(n[i - 1]) ? 2 : 3].push(p);
  }
  const out = [];
  for (const b of buckets) {
    if (b.length < 50000) b.sort((a, c) => a.length - c.length); // shorter path = more likely what you want
    for (const p of b) {
      if (out.length >= limit) return out;
      const dir = p.endsWith('\\'), clean = dir ? p.slice(0, -1) : p;
      if (fs.existsSync(clean)) out.push({ kind: dir ? 'dir' : 'file', path: clean, name: path.basename(clean) });
    }
  }
  return out;
}

parentPort.on('message', ({ id, q }) => parentPort.postMessage({ id, res: search(q, 40), count: idx.size, ready }));
crawl();
