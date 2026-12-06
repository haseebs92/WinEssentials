const { app, BrowserWindow, clipboard, screen, ipcMain, desktopCapturer, Menu, Tray, nativeImage, nativeTheme, globalShortcut, shell, net, powerMonitor, session, dialog, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const { autoUpdater } = require('electron-updater');
const { createVaultService } = require('./vault-service');
const { createDrive } = require('./gdrive');
const { createAutofillServer } = require('./autofill-server');
const { createPhoneLink } = require('./phone-link');
const Hotkeys = require('./hotkeys');
const { execFile, spawn } = require('child_process');

// Renamed from Clipboard Panel in 1.4.0: keep using the old data folder so the vault, history and settings carry over.
app.setPath('userData', path.join(app.getPath('appData'), 'Clipboard Panel'));
if (!app.requestSingleInstanceLock()) app.quit();


const dir = app.getPath('userData');
const imgDir = path.join(dir, 'img');
const dataFile = path.join(dir, 'data.json');
fs.mkdirSync(imgDir, { recursive: true });

const data = { settings: { max: 30, position: 'right', startup: true, hover: true, vaultLock: 0, vaultLockWin: false, phoneSync: false, phoneClip: true, phones: [], clipClear: 30, theme: 'system', vaultProtect: true, autofill: false, autofillTokens: [], hotkeys: {} }, clips: [], shots: [] };
try {
  const saved = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  Object.assign(data.settings, saved.settings);
  data.clips = saved.clips || [];
  data.shots = saved.shots || [];
} catch {}
// 1.3.4: auto-lock became optional (0 = never) and off by default; move the old default (5 minutes) to never, once.
if (!data.settings.lockV2) { if (data.settings.vaultLock === 5) data.settings.vaultLock = 0; data.settings.lockV2 = true; }

nativeTheme.themeSource = ['dark', 'light'].includes(data.settings.theme) ? data.settings.theme : 'system';
let secretOnClipboard = null;
let win, tray, keepOpen = false, sticky = false, capturing = false, menuOpen = false, outsideSince = 0, lastKey = null, hideTimer = null;

function save() {
  fs.writeFileSync(dataFile, JSON.stringify(data));
  if (win) win.webContents.send('data', data);
}

// Pinned items never count toward / get evicted by the history limit.
function trim(list) {
  let n = 0;
  return list.filter(it => {
    if (it.pinned || ++n <= data.settings.max) return true;
    if (it.img) fs.rm(it.img, () => {});
    return false;
  });
}

function add(name, item, image) {
  const list = data[name];
  const i = list.findIndex(x => x.key === item.key);
  if (i >= 0) list.unshift(list.splice(i, 1)[0]); // already have it: bump to top
  else {
    item.id = crypto.randomUUID();
    item.t = Date.now();
    if (image) {
      item.img = path.join(imgDir, item.id + '.png');
      fs.writeFileSync(item.img, image.toPNG());
      Object.assign(item, image.getSize());
    }
    list.unshift(item);
  }
  data[name] = trim(list);
  save();
}

// ponytail: hashes a 48px downscale, two images identical at that size dedupe as one; hash full bitmap if that bites.
const keyOf = img => 'i:' + JSON.stringify(img.getSize()) + crypto.createHash('md5').update(img.resize({ width: 48 }).toBitmap()).digest('hex');
const textItem = t => ({ kind: /^https?:\/\/\S+$/i.test(t.trim()) ? 'link' : 'text', key: 't:' + t, text: t });
const fileItem = f => ({ kind: 'file', key: 'f:' + f, file: f, name: path.basename(f), size: fileSize(f) });

function fileSize(f) {
  try { return fs.statSync(f).size; } catch { return 0; }
}

// ponytail: polls every 700ms (Electron has no clipboard-change event); a native listener would cost a C++ addon.
// Shared clipboard (phone-link.js): images go to the phone as PNG, at most 2048 px. The same image isn't sent twice within 3 s
// (copying from the panel, a screenshot and the clipboard poll can all see one image).
let phoneSent = { key: '', at: 0 };
function imageToPhone(img, key) {
  if (data.settings.phoneClip === false || img.isEmpty() || (key === phoneSent.key && Date.now() - phoneSent.at < 3000)) return;
  phoneSent = { key, at: Date.now() };
  const { width, height } = img.getSize(), s = Math.min(1, 2048 / Math.max(width, height));
  phoneLink.pushClip('', (s < 1 ? img.resize({ width: Math.round(width * s), height: Math.round(height * s) }) : img).toPNG());
}

function poll() {
  let item, image;
  const fb = clipboard.readBuffer('FileNameW'); // Explorer "copy file" (first file only)
  if (fb.length) {
    item = fileItem(fb.toString('utf16le').split('\0')[0]);
    if (item.key !== lastKey && /\.(png|jpe?g|gif|bmp|webp)$/i.test(item.file)) imageToPhone(nativeImage.createFromPath(item.file), item.key); // an image file copied in Explorer
  }
  else {
    const t = clipboard.readText();
    if (t === secretOnClipboard) return; // a vault password: never goes into history
    if (t.trim()) {
      item = textItem(t);
      if (item.key !== lastKey && data.settings.phoneClip !== false) phoneLink.pushClip(t); // shared clipboard (phone-link.js)
    }
    else {
      const img = clipboard.readImage();
      if (!img.isEmpty()) {
        image = img; item = { kind: 'image', key: keyOf(img) };
        if (item.key !== lastKey) imageToPhone(img, item.key);
      }
    }
  }
  if (!item || item.key === lastKey) return;
  lastKey = item.key;
  add('clips', item, image);
}

// ---------- panel window ----------
function panelBounds() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  if (data.settings.position === 'top') {
    const w = Math.min(940, d.width - 40);
    return { x: Math.round(d.x + (d.width - w) / 2), y: d.y, width: w, height: 320 };
  }
  const h = Math.min(880, d.height - 40);
  return { x: d.x + d.width - 460, y: Math.round(d.y + (d.height - h) / 2), width: 460, height: h };
}

// Only the middle 40% of the right edge / top edge triggers the panel.
function inTrigger(p) {
  const d = screen.getDisplayNearestPoint(p).bounds;
  if (data.settings.position === 'top')
    return p.y <= d.y + 1 && p.x > d.x + d.width * 0.3 && p.x < d.x + d.width * 0.7;
  return p.x >= d.x + d.width - 2 && p.y > d.y + d.height * 0.3 && p.y < d.y + d.height * 0.7;
}

function showPanel(view, focus) {
  clearTimeout(hideTimer); hideTimer = null;
  const b = panelBounds(), c = win.getBounds();
  if (b.x !== c.x || b.y !== c.y || b.width !== c.width || b.height !== c.height) win.setBounds(b);
  win.webContents.send('shown', { view, focus });
  if (focus) { sticky = true; win.show(); win.focus(); }
  else if (!win.isVisible()) win.showInactive();
}

// Fade out first, then hide: the window's last painted frame is then invisible, so the next show
// can't flash a stale full panel before the slide-in starts (that was the stutter).
function hidePanel() {
  if (quitting || !win || win.isDestroyed()) return;
  if (!win.isVisible() || hideTimer) return;
  sticky = false;
  win.webContents.send('hiding');
  hideTimer = setTimeout(() => { win.hide(); hideTimer = null; }, 160);
}

function hover() {
  if (quitting || !win || win.isDestroyed() || capturing || menuOpen || sticky) return;
  const p = screen.getCursorScreenPoint();
  if (!win.isVisible() || hideTimer) { if (data.settings.hover && inTrigger(p)) showPanel(); return; }
  const b = win.getBounds();
  const inside = p.x >= b.x - 8 && p.x <= b.x + b.width + 8 && p.y >= b.y - 8 && p.y <= b.y + b.height + 8;
  if (inside || keepOpen || win.isFocused() || inTrigger(p)) outsideSince = 0;
  else if (!outsideSince) outsideSince = Date.now();
  else if (Date.now() - outsideSince > 600) { hidePanel(); outsideSince = 0; }
}

// ---------- screenshot ----------
async function capture() {
  if (capturing) return;
  capturing = true;
  hidePanel();
  await new Promise(r => setTimeout(r, 250)); // let the panel fade off screen
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) },
  });
  const full = (sources.find(s => s.display_id === String(d.id)) || sources[0]).thumbnail;

  const cw = new BrowserWindow({
    ...d.bounds, show: false, frame: false, resizable: false, movable: false, alwaysOnTop: true,
    skipTaskbar: true, enableLargerThanScreen: true, backgroundColor: '#000',
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  cw.setAlwaysOnTop(true, 'screen-saver');
  cw.loadFile('capture.html');
  cw.webContents.once('did-finish-load', () => cw.webContents.send('img', full.toDataURL()));
  ipcMain.once('capture-ready', () => { cw.setBounds(d.bounds); cw.show(); cw.focus(); });

  const rect = await new Promise(res => {
    const done = (_e, r) => res(r);
    ipcMain.once('capture-done', done);
    cw.on('closed', () => { ipcMain.removeListener('capture-done', done); res(null); });
  });
  if (!cw.isDestroyed()) cw.close();
  ipcMain.removeAllListeners('capture-ready');

  if (rect && rect.w > 2 && rect.h > 2) {
    const k = full.getSize().width / d.bounds.width;
    const img = full.crop({ x: Math.round(rect.x * k), y: Math.round(rect.y * k), width: Math.round(rect.w * k), height: Math.round(rect.h * k) });
    clipboard.writeImage(img);
    lastKey = keyOf(clipboard.readImage()); // keep it out of clipboard history; it lives in Screenshots
    imageToPhone(img, lastKey);
    add('shots', { kind: 'image', key: keyOf(img) + ':' + Date.now() }, img);
    showPanel('shot');
  }
  capturing = false;
}

// ---------- drag & drop into the panel ----------
async function imageFromUrl(url) {
  try {
    if (url.startsWith('data:')) return nativeImage.createFromDataURL(url);
    const r = await net.fetch(url);
    if (!(r.headers.get('content-type') || '').startsWith('image/')) return null;
    const img = nativeImage.createFromBuffer(Buffer.from(await r.arrayBuffer())); // png/jpeg/bmp/gif/ico; webp comes back empty
    return img.isEmpty() ? null : img;
  } catch { return null; }
}

ipcMain.on('drop', async (_e, { files = [], text = '', imgUrl = '', toShots }) => {
  const imgList = toShots ? 'shots' : 'clips';
  for (const f of files) {
    const img = /\.(png|jpe?g|bmp|gif|ico)$/i.test(f) ? nativeImage.createFromPath(f) : null;
    if (img && !img.isEmpty()) add(imgList, { kind: 'image', key: keyOf(img) }, img);
    else add('clips', fileItem(f));
  }
  if (files.length) return;
  const img = imgUrl && await imageFromUrl(imgUrl);
  if (img) add(imgList, { kind: 'image', key: keyOf(img) }, img);
  else if (text.trim()) add('clips', textItem(text));
});

// ---------- fast search: apps (Start menu) + files (indexer.js worker) ----------
let apps = [];
const indexer = new Worker(path.join(__dirname, 'indexer.js').replace('app.asar', 'app.asar.unpacked'),
  { workerData: { cacheFile: path.join(dir, 'file-index.txt') } });
const waiting = new Map();
let seq = 0;
indexer.on('message', m => { waiting.get(m.id)?.(m); waiting.delete(m.id); });

const expand = s => (s || '').replace(/%(\w+)%/g, (_, v) => process.env[v] || '');
const KNOWN_FOLDERS = {
  '{6D809377-6AF0-444B-8957-A3773F02200E}': process.env.ProgramW6432 || process.env.ProgramFiles,
  '{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}': process.env['ProgramFiles(x86)'],
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}': path.join(process.env.windir || 'C:\\Windows', 'System32'),
  '{F38BF404-1D43-42F2-9305-67DE0B28FC23}': process.env.windir,
};

// Shortcut -> real exe. Self-updating apps (Roblox, Discord...) leave shortcuts pointing at deleted
// version folders, so look for the same exe in sibling version folders.
function resolveLnk(p) {
  let l;
  try { l = shell.readShortcutLink(p); } catch { return { target: '', icon: '' }; }
  let target = expand(l.target);
  if (target && !fs.existsSync(target) && /\.exe$/i.test(target)) {
    const exe = path.basename(target), versions = path.dirname(path.dirname(target));
    target = '';
    try {
      for (const d of fs.readdirSync(versions)) {
        const c = path.join(versions, d, exe);
        if (fs.existsSync(c)) { target = c; break; }
      }
    } catch {}
  }
  const icon = expand(l.icon);
  return { target, icon: icon && fs.existsSync(icon) ? icon : '', dead: !!l.target && !fs.existsSync(expand(l.target)) };
}

// Store app logo: manifest's Square44x44Logo, picking the best size/theme variant on disk.
function uwpLogo(installDir, appId) {
  try {
    const xml = fs.readFileSync(path.join(installDir, 'AppxManifest.xml'), 'utf8');
    const start = xml.search(new RegExp(`<Application[^>]*\\sId="${appId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
    if (start < 0) return '';
    const block = xml.slice(start, xml.indexOf('</Application>', start));
    const logo = (block.match(/Square44x44Logo="([^"]+)"/) || block.match(/Square150x150Logo="([^"]+)"/) || [])[1];
    if (!logo) return '';
    const full = path.join(installDir, logo);
    if (fs.existsSync(full)) return full;
    const d = path.dirname(full), base = path.basename(full, path.extname(full)).toLowerCase() + '.';
    const score = f => {
      const ts = +(f.match(/targetsize-(\d+)/) || [])[1] || 0, sc = +(f.match(/scale-(\d+)/) || [])[1] || 0;
      return (f.includes('contrast') ? -5000 : 0) + (f.includes('lightunplated') ? -1500 : f.includes('unplated') ? 1000 : 0)
        + (ts ? (ts >= 48 ? 500 - ts : ts) : sc ? 200 - Math.abs(sc - 200) / 10 : 0);
    };
    const c = fs.readdirSync(d).map(f => f.toLowerCase()).filter(f => f.startsWith(base) && f.endsWith('.png'))
      .sort((a, b) => score(b) - score(a))[0];
    return c ? path.join(d, c) : '';
  } catch { return ''; }
}

function scanApps() {
  const found = new Map();
  const put = a => { if (!found.has(a.name.toLowerCase())) found.set(a.name.toLowerCase(), a); };
  const walk = d => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch {}
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(lnk|url|appref-ms)$/i.test(e.name) && !/uninstall/i.test(e.name)) {
        const name = e.name.replace(/\.[^.]+$/, '');
        if (!/\.lnk$/i.test(p)) { put({ kind: 'app', name, path: p, icon: p, shell: p }); continue; }
        const r = resolveLnk(p);
        // dead shortcut: launch the exe we found instead; no exe found -> skip it entirely
        if (r.dead) { if (r.target) put({ kind: 'app', name, path: r.target, icon: r.target, shell: r.target }); }
        else put({ kind: 'app', name, path: p, icon: r.icon || r.target || p, shell: p });
      }
    }
  };
  walk(path.join(process.env.ProgramData, 'Microsoft\\Windows\\Start Menu\\Programs'));
  walk(path.join(app.getPath('appData'), 'Microsoft\\Windows\\Start Menu\\Programs'));
  apps = [...found.values()];

  // Everything else Windows lists in Start (Store apps, shell apps): launched via shell:AppsFolder.
  const ps = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ConvertTo-Json -Compress -Depth 3 @{ apps = @(Get-StartApps | Select Name, AppID); '
    + 'pk = @(Get-AppxPackage | Select PackageFamilyName, InstallLocation) }';
  execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, maxBuffer: 64 << 20 }, (err, out) => {
    if (err) return;
    try {
      const { apps: start, pk } = JSON.parse(out);
      const dirs = new Map(pk.map(p => [p.PackageFamilyName, p.InstallLocation]));
      for (const a of start) {
        if (found.has(a.Name.toLowerCase())) continue;
        let icon = '';
        if (a.AppID.includes('!')) {
          const [pfn, id] = a.AppID.split('!');
          if (dirs.has(pfn)) icon = uwpLogo(dirs.get(pfn), id);
        } else {
          const p = a.AppID.replace(/^\{[0-9A-F-]+\}/i, g => KNOWN_FOLDERS[g.toUpperCase()] || g);
          if (fs.existsSync(p)) icon = p;
        }
        put({ kind: 'app', name: a.Name, appId: a.AppID, icon, shell: 'shell:AppsFolder\\' + a.AppID });
      }
      apps = [...found.values()];
    } catch {}
  });
}

function rankApps(q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...apps].sort((a, b) => a.name.localeCompare(b.name)); // empty query: list every app
  const score = n => { const i = n.indexOf(terms[0]); return i === 0 ? 0 : /[\s._\-(]/.test(n[i - 1]) ? 1 : 2; };
  return apps.filter(a => terms.every(t => a.name.toLowerCase().includes(t)))
    .map(a => [score(a.name.toLowerCase()), a]).sort((x, y) => x[0] - y[0] || x[1].name.length - y[1].name.length)
    .slice(0, 10).map(x => x[1]);
}

ipcMain.handle('find', (_e, q) => new Promise(res => {
  const id = ++seq;
  waiting.set(id, m => res({
    results: [...rankApps(q), ...m.res.map(r => ({ ...r, icon: r.path }))],
    files: m.count, apps: apps.length, ready: m.ready,
  }));
  indexer.postMessage({ id, q });
}));

// Icons. Windows returns one generic icon for shortcuts and icon-less exes, so detect that and dig further.
let genericP;
const generic = () => genericP ??= Promise.all(['exe', 'lnk'].map(x =>
  app.getFileIcon(path.join(app.getPath('temp'), 'no-such-file.' + x), { size: 'large' }).then(i => i.toDataURL()).catch(() => '')));
async function realIcon(p) {
  const u = (await app.getFileIcon(p, { size: 'large' })).toDataURL();
  return (await generic()).includes(u) ? '' : u;
}
// The Windows shell's own icon renderer (what Start/Explorer use), via IShellItemImageFactory. Works for
// exes Electron can't read, shortcuts, and shell:AppsFolder items (Store + built-in apps). Batched:
// everything requested within 40ms shares one PowerShell run.
const SHELL_ICON_PS = String.raw`
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Drawing; using System.Drawing.Imaging; using System.IO; using System.Runtime.InteropServices;
public static class ShellIcon {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm); }
  [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
    [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  public static string Get(string p) {
    IShellItemImageFactory f; IntPtr h;
    SHCreateItemFromParsingName(p, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
    SIZE s; s.cx = 48; s.cy = 48;
    if (f.GetImage(s, 0x4 /* ICONONLY */, out h) != 0) return "-";
    try {
      using (var src = Image.FromHbitmap(h)) {
        var d = src.LockBits(new Rectangle(0, 0, src.Width, src.Height), ImageLockMode.ReadOnly, src.PixelFormat);
        try {
          using (var argb = new Bitmap(d.Width, d.Height, d.Stride, PixelFormat.Format32bppArgb, d.Scan0)) // keep alpha
          using (var m = new MemoryStream()) { argb.Save(m, ImageFormat.Png); return Convert.ToBase64String(m.ToArray()); }
        } finally { src.UnlockBits(d); }
      }
    } finally { DeleteObject(h); }
  }
}
'@
foreach ($p in [Console]::In.ReadToEnd().Split([char]10)) { if ($p) { try { [ShellIcon]::Get($p.Trim()) } catch { '-' } } }
`;
const shellIconScript = path.join(dir, 'shell-icon.ps1');
fs.writeFileSync(shellIconScript, SHELL_ICON_PS);
let shellQueue = [], shellTimer;
const shellIcon = p => new Promise(res => {
  shellQueue.push([p, res]);
  clearTimeout(shellTimer);
  shellTimer = setTimeout(() => {
    const q = shellQueue; shellQueue = [];
    const ps = execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', shellIconScript],
      { windowsHide: true, maxBuffer: 64 << 20 }, (_err, out) => {
        const lines = (out || '').split(/\r?\n/);
        q.forEach(([, r], i) => r(lines[i] && lines[i] !== '-' ? 'data:image/png;base64,' + lines[i] : ''));
      });
    ps.stdin.end(q.map(x => x[0]).join('\n') + '\n');
  }, 40);
});
async function iconFor(src) {
  if (!src) return '';
  if (/\.lnk$/i.test(src)) { const r = resolveLnk(src); src = r.icon || r.target || src; }
  else if (/\.url$/i.test(src)) {
    try { src = expand(((fs.readFileSync(src, 'utf8').match(/^IconFile=(.+)$/m) || [])[1] || '').trim()) || src; } catch {}
  }
  if (/\.(ico|png)$/i.test(src)) {
    const img = nativeImage.createFromPath(src);
    if (!img.isEmpty()) return img.resize({ width: 48, height: 48, quality: 'best' }).toDataURL();
  }
  if (fs.existsSync(src)) {
    const u = await realIcon(src);
    if (u) return u;
    if (!/\.exe$/i.test(src)) return (await app.getFileIcon(src, { size: 'large' })).toDataURL();
    const n = await shellIcon(src); // Electron's extractor misses some exes (Unity, Roblox)
    if (n) return n;
  } else if (!/\.exe$/i.test(src)) return '';
  // exe missing or icon-less (e.g. a game launcher): borrow from a sibling .ico or exe
  const d = path.dirname(src);
  let ents = [];
  try { ents = fs.readdirSync(d); } catch {}
  const ico = ents.find(f => /\.ico$/i.test(f));
  if (ico) return iconFor(path.join(d, ico));
  for (const f of ents.filter(f => /\.exe$/i.test(f) && !/^unins/i.test(f)).slice(0, 15)) {
    const v = await realIcon(path.join(d, f)).catch(() => '');
    if (v) return v;
  }
  return ''; // renderer draws a letter tile
}
// Last resort for apps: ask the shell to render the Start-menu item itself (built-ins like Control Panel, Run).
async function appIcon({ icon, shell: sh }) {
  const u = await iconFor(icon).catch(() => '');
  if (u && !(await generic()).includes(u)) return u;
  return (sh && await shellIcon(sh)) || u;
}
const icons = new Map();
ipcMain.handle('icon', (_e, req) => {
  const k = JSON.stringify(req);
  if (!icons.has(k)) icons.set(k, appIcon(req));
  return icons.get(k);
});
ipcMain.on('open', (_e, it) => {
  if (it.appId) spawn('explorer.exe', ['shell:AppsFolder\\' + it.appId], { detached: true });
  else shell.openPath(it.path);
  hidePanel();
});
ipcMain.on('reveal', (_e, p) => shell.showItemInFolder(p));

// ---------- clipboard item actions ----------
function findItem({ list, id }) {
  return data[list === 'shots' ? 'shots' : 'clips'].find(x => x.id === id);
}

function copyItem(it) {
  if (it.kind === 'image') { const img = nativeImage.createFromPath(it.img); clipboard.writeImage(img); imageToPhone(img, keyOf(img)); }
  else clipboard.writeText(it.kind === 'file' ? it.file : it.text); // ponytail: files paste back as their path, not as a file
}

function remove(list, it) {
  data[list] = data[list].filter(x => x !== it);
  if (it.img) fs.rm(it.img, () => {});
  save();
}

// Hotkeys only work while the app runs, so the installed app starts with Windows by default.
// Dev runs (npm start) never touch startup: their path changes, leaving dead entries behind.
function applyStartup() {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!data.settings.startup });
}

// App icon (assets/icon.svg, rendered to a multi-size .ico): tray, windows and taskbar.
const trayIcon = () => nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.ico'));

ipcMain.handle('state', () => data);

// ---------- password vault (crypto: vault.js, rules: vault-service.js, model: vault-schema.js) ----------
// Copies a secret: kept out of our history (lastKey), out of Windows' Win+V history and cloud
// clipboard (exclusion formats via .NET; Electron can't set them alongside text), and cleared after N seconds (Settings).
const SECRET_COPY_PS = String.raw`
Add-Type -AssemblyName System.Windows.Forms
$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()))
$d = New-Object System.Windows.Forms.DataObject
$d.SetData([System.Windows.Forms.DataFormats]::UnicodeText, $t)
foreach ($f in 'ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard') {
  $d.SetData($f, (New-Object IO.MemoryStream (,[byte[]](0, 0, 0, 0))))
}
[System.Windows.Forms.Clipboard]::SetDataObject($d, $true)
`;
let clearTimer;
// Checked by poll() itself, not via lastKey: the copy lands asynchronously, so poll may run in between.
function copySecret(v, seconds = 30) {
  secretOnClipboard = v;
  const ps = execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', SECRET_COPY_PS], { windowsHide: true },
    err => { if (err) clipboard.writeText(v); });
  ps.stdin.end(Buffer.from(v, 'utf8').toString('base64')); // via stdin: never on a command line
  clearTimeout(clearTimer);
  clearTimer = setTimeout(() => { if (clipboard.readText() === v) clipboard.clear(); }, seconds * 1000);
}

const broadcast = (ch, arg) => BrowserWindow.getAllWindows().forEach(w => w.webContents.send(ch, arg));
// File pickers for backup / restore / import / export, attached to whichever window asked.
const parentWin = () => BrowserWindow.getFocusedWindow() || vaultWin || undefined;
const dialogs = {
  save: async opts => { const r = await dialog.showSaveDialog(parentWin(), { ...opts, defaultPath: path.join(app.getPath('documents'), opts.defaultPath) }); return r.canceled ? null : r.filePath; },
  open: async opts => { const r = await dialog.showOpenDialog(parentWin(), { ...opts, properties: ['openFile'] }); return r.canceled ? null : r.filePaths[0]; },
};
// Google Drive sync: refresh token encrypted with Windows DPAPI, tied to this Windows account.
const drive = createDrive({ file: path.join(dir, 'gdrive.json'), openExternal: u => shell.openExternal(u),
  protect: { encrypt: s => safeStorage.encryptString(s).toString('base64'), decrypt: b => safeStorage.decryptString(Buffer.from(b, 'base64')) } });
const vaultSvc = createVaultService({ ipcMain, shell, file: path.join(dir, 'vault.json'), settings: () => data.settings, copySecret, broadcast, dialogs, drive });
// optional (Settings): also lock when Windows locks or the PC sleeps
const lockWithWindows = () => { if (data.settings.vaultLockWin) vaultSvc.lock(); };
powerMonitor.on('lock-screen', lockWithWindows);
powerMonitor.on('suspend', lockWithWindows);

// Full vault window (the panel tab is the quick-access view of the same vault).
let vaultWin = null;
const overlay = () => nativeTheme.shouldUseDarkColors ? { color: '#11151c', symbolColor: '#c9d1dc', height: 40 } : { color: '#f4f6f9', symbolColor: '#3b4452', height: 40 };
function openVaultWindow() {
  if (vaultWin && !vaultWin.isDestroyed()) { if (vaultWin.isMinimized()) vaultWin.restore(); vaultWin.show(); vaultWin.focus(); return; }
  vaultWin = new BrowserWindow({
    width: 1180, height: 760, minWidth: 880, minHeight: 560, show: false, title: 'WinEssentials · Passwords',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#11151c' : '#f4f6f9',
    titleBarStyle: 'hidden', titleBarOverlay: overlay(), icon: trayIcon(),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  vaultWin.setContentProtection(!!data.settings.vaultProtect); // keeps passwords out of screenshots / screen shares
  vaultWin.setMenu(null);
  vaultWin.loadFile('vault.html');
  vaultWin.once('ready-to-show', () => vaultWin.show());
  vaultWin.on('closed', () => { vaultWin = null; });
}
nativeTheme.on('updated', () => { if (vaultWin && !vaultWin.isDestroyed()) vaultWin.setTitleBarOverlay(overlay()); });
ipcMain.on('vault-window', () => { hidePanel(); launcher?.hide(); openVaultWindow(); });

// Quick launcher: floating vault search on a global shortcut. Hides when it loses focus.
let launcher = null;
function toggleLauncher() {
  if (launcher && !launcher.isDestroyed() && launcher.isVisible()) return launcher.hide();
  const W = 700, H = 480;
  if (!launcher || launcher.isDestroyed()) {
    launcher = new BrowserWindow({ width: W, height: H, show: false, frame: false, transparent: true, resizable: false, alwaysOnTop: true,
      skipTaskbar: true, hasShadow: false, webPreferences: { preload: path.join(__dirname, 'preload.js') } });
    launcher.setAlwaysOnTop(true, 'pop-up-menu');
    launcher.loadFile('launcher.html');
    launcher.on('blur', () => { if (!quitting && !launcher.isDestroyed()) launcher.hide(); });
  }
  launcher.setContentProtection(!!data.settings.vaultProtect);
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  launcher.setBounds({ x: Math.round(d.x + (d.width - W) / 2), y: Math.round(d.y + d.height * 0.16), width: W, height: H });
  const reveal = () => { launcher.show(); launcher.focus(); launcher.webContents.send('launcher-shown'); };
  if (launcher.webContents.isLoading()) launcher.webContents.once('did-finish-load', reveal); else reveal();
}
ipcMain.on('launcher-hide', () => { if (launcher && !launcher.isDestroyed()) launcher.hide(); });

// ---------- browser autofill (see autofill-server.js for the trust model) ----------
const EXTENSION_ID = 'cmenaldehmfdnmaghjdffcjcffdhfpoi'; // fixed by the public key in browser-extension/manifest.json
const HOST_NAME = 'com.clipboardpanel.vault';
const BROWSERS = { Chrome: 'Google\\Chrome', Edge: 'Microsoft\\Edge', Brave: 'BraveSoftware\\Brave-Browser', Chromium: 'Chromium' };
const unpacked = p => (app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked', p) : path.join(__dirname, p));
const extensionDir = unpacked('browser-extension');
const pipeName = '\\\\.\\pipe\\clipboard-panel-' + crypto.createHash('sha256').update(dir).digest('hex').slice(0, 16);
const hostDir = path.join(dir, 'native-messaging');

const autofillServer = createAutofillServer({
  pipe: pipeName,
  autofill: vaultSvc.autofill,
  tokens: () => data.settings.autofillTokens || [],
  saveTokens: t => { data.settings.autofillTokens = t; save(); },
  approve: async (code, browser) => {
    app.focus({ steal: true });
    const r = await dialog.showMessageBox({ type: 'question', title: 'WinEssentials', buttons: ['Allow', 'Deny'], defaultId: 1, cancelId: 1, noLink: true,
      message: `Allow ${browser} to fill your passwords?`,
      detail: `The WinEssentials browser extension is asking to connect.\n\nOnly allow it if you just clicked Connect in the extension and it shows this code:\n\n      ${code}` });
    return r.response === 0;
  },
  onUnlock: () => { if (!(launcher && !launcher.isDestroyed() && launcher.isVisible())) toggleLauncher(); },
});

// Registers our native messaging host for the current user only (HKCU), or removes it.
function setBrowserIntegration(on) {
  const reg = args => new Promise(res => execFile('reg.exe', args, { windowsHide: true }, err => res(!err)));
  if (on) {
    fs.mkdirSync(hostDir, { recursive: true });
    const bat = path.join(hostDir, 'host.bat');
    fs.writeFileSync(bat, `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" "${unpacked('native-host.js')}" --pipe=${pipeName} %*\r\n`);
    const manifest = path.join(hostDir, HOST_NAME + '.json');
    fs.writeFileSync(manifest, JSON.stringify({ name: HOST_NAME, description: 'WinEssentials password autofill', path: bat, type: 'stdio',
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`] }, null, 2));
    autofillServer.start();
    return Promise.all(Object.values(BROWSERS).map(b => reg(['add', `HKCU\\Software\\${b}\\NativeMessagingHosts\\${HOST_NAME}`, '/ve', '/t', 'REG_SZ', '/d', manifest, '/f'])));
  }
  autofillServer.stop();
  return Promise.all(Object.values(BROWSERS).map(b => reg(['delete', `HKCU\\Software\\${b}\\NativeMessagingHosts\\${HOST_NAME}`, '/f'])));
}
const autofillState = () => ({ enabled: !!data.settings.autofill, running: autofillServer.running, extensionDir, extensionId: EXTENSION_ID,
  browsers: (data.settings.autofillTokens || []).map(t => ({ id: t.hash.slice(0, 12), browser: t.browser, added: t.added })) });
ipcMain.handle('vault-autofill-state', () => autofillState());
ipcMain.handle('vault-autofill-set', async (_e, { enabled }) => {
  data.settings.autofill = !!enabled;
  if (!enabled) data.settings.autofillTokens = []; // turning it off forgets every paired browser
  save();
  await setBrowserIntegration(!!enabled);
  return autofillState();
});
ipcMain.handle('vault-autofill-revoke', (_e, { id }) => {
  data.settings.autofillTokens = (data.settings.autofillTokens || []).filter(t => t.hash.slice(0, 12) !== id);
  save();
  return autofillState();
});
// Wi-Fi link to the phone app (phone-link.js). Paired phones' keys are sealed with Windows DPAPI in data.json.
const phoneLink = createPhoneLink({
  vaultFile: path.join(dir, 'vault.json'),
  mergeVault: text => vaultSvc.mergePhone(text),
  devices: () => (data.settings.phones || []).flatMap(p => {
    try { return [{ ...p, key: Buffer.from(safeStorage.decryptString(Buffer.from(p.key, 'base64')), 'base64') }]; } catch { return []; }
  }),
  saveDevices: list => {
    data.settings.phones = list.map(p => ({ id: p.id, name: p.name, added: p.added, lastSeen: p.lastSeen || 0,
      key: safeStorage.encryptString(p.key.toString('base64')).toString('base64') }));
    save();
  },
});
const phoneState = () => ({ enabled: !!data.settings.phoneSync, clip: data.settings.phoneClip !== false, ...phoneLink.state() });
ipcMain.handle('vault-phone-clip', (_e, { enabled }) => { data.settings.phoneClip = !!enabled; save(); return phoneState(); });
ipcMain.handle('vault-phone-state', () => phoneState());
ipcMain.handle('vault-phone-set', (_e, { enabled }) => {
  data.settings.phoneSync = !!enabled; save();
  if (enabled) phoneLink.start(); else phoneLink.stop();
  return phoneState();
});
ipcMain.handle('vault-phone-pair', () => { data.settings.phoneSync = true; save(); phoneLink.startPairing(); return phoneState(); });
ipcMain.handle('vault-phone-cancel', () => { phoneLink.cancelPairing(); return phoneState(); });
ipcMain.handle('vault-phone-remove', (_e, { id }) => { phoneLink.remove(String(id)); return phoneState(); });
ipcMain.handle('vault-autofill-folder', () => { shell.openPath(extensionDir); clipboard.writeText(extensionDir); return {}; });

// ---------- auto-update (GitHub Releases, see README) ----------
// Downloads in the background; installs when the app quits, or right away via "Restart to update".
let update = { state: app.isPackaged ? 'idle' : 'dev' };
const setUpdate = u => { update = u; win?.webContents.send('update', { ...update, version: app.getVersion() }); };
autoUpdater.on('checking-for-update', () => setUpdate({ state: 'checking' }));
autoUpdater.on('update-not-available', () => setUpdate({ state: 'latest' }));
autoUpdater.on('update-available', i => setUpdate({ state: 'downloading', next: i.version, percent: 0 }));
autoUpdater.on('download-progress', p => setUpdate({ ...update, state: 'downloading', percent: Math.round(p.percent) }));
autoUpdater.on('update-downloaded', i => {
  setUpdate({ state: 'ready', next: i.version });
  tray?.displayBalloon({ title: 'WinEssentials update ready', content: `Version ${i.version} installs when you restart the app.` });
});
autoUpdater.on('error', e => setUpdate({ state: 'error', message: String(e.message || e).split('\n')[0] }));
const checkUpdates = () => { if (app.isPackaged) autoUpdater.checkForUpdates().catch(() => {}); };
ipcMain.handle('update-state', () => ({ ...update, version: app.getVersion() }));
ipcMain.on('check-update', checkUpdates);
ipcMain.on('install-update', () => autoUpdater.quitAndInstall(true, true));
ipcMain.on('copy', (_e, ref) => { const it = findItem(ref); if (it) copyItem(it); });
ipcMain.on('capture', capture);
ipcMain.on('hide', hidePanel);
ipcMain.on('keepOpen', (_e, v) => { keepOpen = !!v; });
ipcMain.on('clear', () => {
  data.clips.filter(x => !x.pinned).forEach(x => x.img && fs.rm(x.img, () => {}));
  data.clips = data.clips.filter(x => x.pinned);
  save();
});
const PAGE_SETTINGS = ['max', 'position', 'hover', 'startup', 'vaultLock', 'vaultLockWin', 'clipClear', 'theme', 'vaultProtect'];
ipcMain.on('settings', (_e, patch) => {
  for (const k of PAGE_SETTINGS) if (patch && k in patch) data.settings[k] = patch[k];
  data.settings.max = Math.max(1, Math.min(500, parseInt(data.settings.max) || 30));
  data.settings.vaultLock = Math.max(0, Math.min(240, parseInt(data.settings.vaultLock) || 0)); // 0 = never
  data.settings.vaultLockWin = !!data.settings.vaultLockWin;
  data.settings.clipClear = Math.max(5, Math.min(300, parseInt(data.settings.clipClear) || 30));
  if (!['system', 'dark', 'light'].includes(data.settings.theme)) data.settings.theme = 'system';
  data.settings.vaultProtect = !!data.settings.vaultProtect;
  nativeTheme.themeSource = data.settings.theme;
  if (vaultWin && !vaultWin.isDestroyed()) vaultWin.setContentProtection(data.settings.vaultProtect);
  if (launcher && !launcher.isDestroyed()) launcher.setContentProtection(data.settings.vaultProtect);
  vaultSvc.touch();
  data.clips = trim(data.clips);
  data.shots = trim(data.shots);
  applyStartup();
  if (win.isVisible()) win.setBounds(panelBounds());
  save();
});
ipcMain.on('menu', (_e, ref) => {
  const it = findItem(ref);
  if (!it) return;
  const list = ref.list === 'shots' ? 'shots' : 'clips';
  menuOpen = true;
  Menu.buildFromTemplate([
    { label: 'Copy', click: () => copyItem(it) },
    { label: it.pinned ? 'Unpin' : 'Pin', click: () => { it.pinned = !it.pinned; save(); } },
    { type: 'separator' },
    { label: 'Delete', click: () => remove(list, it) },
  ]).popup({ window: win, callback: () => { menuOpen = false; } });
});

app.whenReady().then(() => {
  win = new BrowserWindow({
    ...panelBounds(), show: false, frame: false, transparent: true, resizable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile('index.html');
  win.on('blur', () => { if (!quitting && sticky && !menuOpen) hidePanel(); });

  tray = new Tray(trayIcon());
  tray.setToolTip('WinEssentials');
  tray.on('click', () => showPanel(undefined, true));
  const taken = registerHotkeys();
  // Another program already owns a hotkey (e.g. a launcher using Alt+Space): say so instead of failing silently.
  if (taken.length) tray.displayBalloon({ title: 'Shortcut unavailable',
    content: `${taken.map(id => Hotkeys.display(Hotkeys.effective(data.settings.hotkeys)[id])).join(', ')} is used by another program. Pick another in Settings → Keyboard shortcuts.` });
  applyStartup();
  checkUpdates();
  if (data.settings.autofill) setBrowserIntegration(true);
  if (data.settings.phoneSync) phoneLink.start();
  setInterval(checkUpdates, 4 * 60 * 60 * 1000);
  // Just installed or updated: open the panel so it's obvious the app is running and where it lives.
  if (data.settings.lastVersion !== app.getVersion()) {
    const first = !data.settings.lastVersion;
    data.settings.lastVersion = app.getVersion(); save();
    win.webContents.once('did-finish-load', () => setTimeout(() => {
      showPanel(undefined, true);
      tray.displayBalloon({ title: first ? 'WinEssentials is ready' : `WinEssentials updated to ${app.getVersion()}`,
        content: `Touch the ${data.settings.position === 'top' ? 'top' : 'right'} edge of the screen or press Alt + C to open the panel. It lives in the tray.` });
    }, 600));
  }
  scanApps();
  setInterval(scanApps, 10 * 60 * 1000);
  setInterval(poll, 700);
  setInterval(hover, 60);
});

// ---------- global shortcuts (rules in hotkeys.js; chosen in Settings) ----------
// Shortcut-opened panels are "sticky": they stay until Esc, the shortcut again, or clicking elsewhere.
const togglePanel = view => (win.isVisible() && sticky ? hidePanel() : showPanel(view, true));
const HOTKEY_RUN = {
  clip: () => togglePanel('clip'),
  shot: () => capture(),
  search: () => togglePanel('search'),
  quick: () => toggleLauncher(),
  vault: () => { hidePanel(); if (launcher && !launcher.isDestroyed()) launcher.hide(); openVaultWindow(); },
};
let hotkeysPaused = false, hotkeysTaken = [], pauseTimer;
function registerHotkeys() {
  globalShortcut.unregisterAll();
  const keys = Hotkeys.effective(data.settings.hotkeys);
  hotkeysTaken = hotkeysPaused ? [] : Hotkeys.ACTIONS.filter(a => keys[a.id] && !globalShortcut.register(keys[a.id], HOTKEY_RUN[a.id])).map(a => a.id);
  if (tray && !tray.isDestroyed()) {
    tray.setContextMenu(Menu.buildFromTemplate([
      ...Hotkeys.ACTIONS.map(a => ({ label: `${a.label}${keys[a.id] ? `  (${Hotkeys.display(keys[a.id])}${hotkeysTaken.includes(a.id) ? ', taken by another app' : ''})` : ''}`, click: HOTKEY_RUN[a.id] })),
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]));
  }
  return hotkeysTaken;
}
const hotkeyState = () => ({ keys: Hotkeys.effective(data.settings.hotkeys), taken: hotkeysTaken });
ipcMain.handle('hotkeys-get', () => hotkeyState());
ipcMain.handle('hotkeys-set', (_e, { id, accel }) => {
  const action = Hotkeys.ACTIONS.find(a => a.id === id);
  if (!action) return { error: 'Unknown action.' };
  let next = '';
  if (accel) {
    try { next = Hotkeys.normalize(accel); } catch (e) { return { error: e.message }; }
    const keys = Hotkeys.effective(data.settings.hotkeys);
    const clash = Hotkeys.ACTIONS.find(a => a.id !== id && keys[a.id] === next);
    if (clash) return { error: `${Hotkeys.display(next)} is already used for “${clash.label}”.` };
  }
  const before = data.settings.hotkeys[id];
  data.settings.hotkeys = { ...data.settings.hotkeys, [id]: next };
  hotkeysPaused = false;
  if (registerHotkeys().includes(id)) { // another program owns it: keep the old one
    data.settings.hotkeys = { ...data.settings.hotkeys };
    if (before === undefined) delete data.settings.hotkeys[id]; else data.settings.hotkeys[id] = before;
    registerHotkeys();
    return { ...hotkeyState(), error: `${Hotkeys.display(next)} is used by another program. Try a different combination.` };
  }
  save();
  return hotkeyState();
});
// Browser extension shortcuts live in the browser; Brave and Edge also accept this chrome:// address.
ipcMain.handle('hotkeys-ext-page', () => { const address = 'chrome://extensions/shortcuts'; lastKey = 't:' + address; clipboard.writeText(address); return { address }; });
ipcMain.handle('hotkeys-reset', () => { data.settings.hotkeys = {}; hotkeysPaused = false; registerHotkeys(); save(); return hotkeyState(); });
// While the user records a new shortcut, the current ones must not fire. Resumes by itself as a safety net.
ipcMain.handle('hotkeys-pause', (_e, { on }) => {
  clearTimeout(pauseTimer);
  hotkeysPaused = !!on;
  registerHotkeys();
  if (on) pauseTimer = setTimeout(() => { hotkeysPaused = false; registerHotkeys(); }, 20000);
  return hotkeyState();
});

// Hardening: our pages are local files; they never navigate, open windows, or get device permissions.
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-navigate', e => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
});
app.whenReady().then(() => session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false)));

// While quitting, windows close one by one and fire blur; handlers must not touch destroyed windows.
let quitting = false;
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', e => { if (!quitting) e.preventDefault(); });
app.on('will-quit', () => globalShortcut.unregisterAll());
