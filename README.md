# Clipboard Panel

Clipboard history, region screenshots and fast app/file search in a panel at the screen edge.

Hotkeys: **Alt+C** clipboard Â· **Alt+S** screenshot Â· **Alt+Space** search.

## Develop

```powershell
npm install
npm start
```

`npm run dist` builds the installer into `dist/` without publishing it.

## Publishing updates

Installed copies check GitHub Releases on launch and every 4 hours. They download new versions in the background and install them on the next restart (or right away with **Settings â†’ Restart to update**).

### One-time setup

1. Create a **public** GitHub repo named `WinEssentials` (already created with GitHub Desktop). The app downloads updates from it without logging in, so it must be public.
2. In `package.json`, set `build.publish.owner` to your GitHub username (and `repo` if you used a different name).
3. Create a token at GitHub â†’ Settings â†’ Developer settings â†’ Fine-grained tokens. Give it access to that repo with **Contents: Read and write**.

### Every release

1. Bump `"version"` in `package.json` (for example `1.0.0` â†’ `1.0.1`). Updates only go out when the version goes up.
2. Run:

   ```powershell
   $env:GH_TOKEN = "your-token"; npm run release
   ```

   This builds `Clipboard-Panel-Setup-<version>.exe` and uploads it with `latest.yml` to a GitHub Release.

Share the `Clipboard-Panel-Setup-*.exe` from the Releases page for first-time installs. After that, people update automatically.

The installer isn't code-signed, so Windows SmartScreen shows "Windows protected your PC" on first install (**More info â†’ Run anyway**). Updates install without that prompt.
