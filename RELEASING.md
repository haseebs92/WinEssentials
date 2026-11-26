# Developing and releasing

## Develop

```powershell
npm install
npm start
```

`npm run dist` builds the installer into `dist/` without publishing it.

## How updates work

Installed copies check GitHub Releases on launch and every 4 hours. They download new versions in the background and install them on the next restart (or right away with **Settings → Restart to update**). The repo must stay **public** so the app can download updates without logging in. `package.json` points at `haseebs92/WinEssentials` (`build.publish`).

You need a GitHub token: GitHub → Settings → Developer settings → Fine-grained tokens, with access to this repo and **Contents: Read and write**. Never commit it or paste it anywhere public.

## Every release

1. Bump `"version"` in `package.json` (for example `1.0.1` → `1.0.2`) and commit. Updates only go out when the version goes up.
2. Publish:

   ```powershell
   $env:GH_TOKEN = "your-token"; npm run release
   ```

   `release.js` pushes your branch and creates the `v<version>` release and tag. Then electron-builder builds `Clipboard-Panel-Setup-<version>.exe` and uploads it with `latest.yml` and the blockmap.

If the build fails with `EBUSY` on files in `dist`, quit the running Clipboard Panel (tray → Quit), delete `dist`, and run it again.
