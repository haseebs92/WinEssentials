# Clipboard Panel

Clipboard history, region screenshots and fast app/file search in a panel at the screen edge.

[![Download for Windows](https://img.shields.io/badge/Download-Windows%20installer-2563eb?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/haseebs92/WinEssentials/releases/latest)
[![Latest release](https://img.shields.io/github/v/release/haseebs92/WinEssentials?style=for-the-badge&label=latest)](https://github.com/haseebs92/WinEssentials/releases/latest)

Download `Clipboard-Panel-Setup-<version>.exe` from the release page and run it. Updates install automatically after that.

> Windows SmartScreen may say "Windows protected your PC" because the installer isn't code-signed. Click **More info → Run anyway**.

Hotkeys: **Alt+C** clipboard · **Alt+S** screenshot · **Alt+Space** search.

## Develop

```powershell
npm install
npm start
```

`npm run dist` builds the installer into `dist/` without publishing it.

## Publishing updates

Installed copies check GitHub Releases on launch and every 4 hours. They download new versions in the background and install them on the next restart (or right away with **Settings → Restart to update**).

### One-time setup

1. The repo must stay **public**: the app downloads updates from it without logging in.
2. `package.json` already points at `haseebs92/WinEssentials` (`build.publish`).
3. Create a token at GitHub → Settings → Developer settings → Fine-grained tokens. Give it access to this repo with **Contents: Read and write**. Never commit it or paste it anywhere public.

### Every release

1. Bump `"version"` in `package.json` (for example `1.0.0` → `1.0.1`) and commit. Updates only go out when the version goes up.
2. Tag and push (GitHub needs the tag before it creates the release):

   ```powershell
   git tag v1.0.1; git push origin main v1.0.1
   ```

3. Build and publish:

   ```powershell
   $env:GH_TOKEN = "your-token"; npm run release
   ```

   This builds `Clipboard-Panel-Setup-<version>.exe` and uploads it with `latest.yml` to the GitHub Release.
