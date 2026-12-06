// npm run release: create the GitHub release (and its tag) once, then let electron-builder upload into it.
// Without this, electron-builder's parallel uploads can each create a release, leaving duplicates
// whose split assets break auto-update.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { version, build } = require('./package.json');
const { owner, repo } = build.publish;
const token = process.env.GH_TOKEN;
if (!token) { console.error('Set GH_TOKEN first:  $env:GH_TOKEN = "your-token"; npm run release'); process.exit(1); }

const tag = 'v' + version;
const api = (path, opts = {}) => fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
  ...opts, headers: { Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...opts.headers },
});

(async () => {
  const branch = execSync('git rev-parse --abbrev-ref HEAD').toString().trim();
  if (execSync('git status --porcelain').toString().trim()) throw new Error('Commit your changes first.');
  execSync(`git push origin ${branch}`, { stdio: 'inherit' }); // the release tag points at what's on GitHub

  const existing = await api(`/releases/tags/${tag}`);
  if (existing.ok) console.log(`Release ${tag} already exists, uploading into it.`);
  else {
    const r = await api('/releases', { method: 'POST', body: JSON.stringify({ tag_name: tag, target_commitish: branch, name: version }) });
    if (!r.ok) throw new Error(`Creating release ${tag} failed: ${r.status} ${await r.text()}`);
    console.log(`Created release ${tag}.`);
  }
  execSync('npx electron-builder --win nsis --publish always', { stdio: 'inherit' });

  // The Android app: the APK last built from android/ (its versionName), attached to the same release.
  const apkVersion = (fs.readFileSync('android/build.gradle', 'utf8').match(/versionName\s*=?\s*['"]([^'"]+)/) || [])[1];
  const apkName = `WinEssentials-Android-${apkVersion}.apk`, apk = path.join('dist', apkName);
  if (!apkVersion || !fs.existsSync(apk)) { console.log(`No ${apk}: build the Android app first (see RELEASING.md) to attach it.`); return; }
  const rel = await (await api(`/releases/tags/${tag}`)).json();
  for (const a of rel.assets || []) if (/^WinEssentials-Android-.*\.apk$/.test(a.name)) await api(`/releases/assets/${a.id}`, { method: 'DELETE' });
  const up = await fetch(`https://uploads.github.com/repos/${owner}/${repo}/releases/${rel.id}/assets?name=${apkName}`, {
    method: 'POST', body: fs.readFileSync(apk),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/vnd.android.package-archive', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!up.ok) throw new Error(`Uploading ${apkName} failed: ${up.status} ${await up.text()}`);
  console.log(`Attached ${apkName}.`);
})().catch(e => { console.error(e.message); process.exit(1); });
