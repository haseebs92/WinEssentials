<div align="center">

# Clipboard Panel

**Clipboard history, screenshots and instant search, one flick of the mouse away.**

[![Download for Windows](https://img.shields.io/badge/Download-Windows%20installer-2563eb?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/haseebs92/WinEssentials/releases/latest)
[![Latest release](https://img.shields.io/github/v/release/haseebs92/WinEssentials?style=for-the-badge&label=latest)](https://github.com/haseebs92/WinEssentials/releases/latest)

<img src="screenshots/clipboard.png" width="300" alt="Clipboard history panel">&nbsp;&nbsp;<img src="screenshots/search.png" width="300" alt="App and file search">

</div>

## Features

- **Clipboard history:** everything you copy (text, links, images, files) is saved, 30 items by default and adjustable in Settings. Click any item to copy it again.
- **Pin items:** pinned items stay at the top and never get cleared out.
- **Region screenshots:** the screen dims, you drag over the area you want, and it's copied and saved in the panel.
- **Instant search:** finds apps and files on your PC as you type, much faster than Windows search. Apps are listed first, then files.
- **Drag and drop:** drop text, images or files onto the panel to save them.
- **Right side or top:** the panel slides in when your mouse touches the screen edge. You can switch it to open only with hotkeys.
- **Automatic updates:** new versions download in the background and install the next time the app restarts.

<p align="center"><img src="screenshots/top-panel.png" width="720" alt="Panel docked at the top of the screen"></p>

## Password manager

Press **Alt + V** to open it (or use the tray menu), or **Ctrl + Shift + Space** for quick access from anywhere.

- **Encrypted vault:** your master password is turned into a key with scrypt, and everything is encrypted with AES-256-GCM. The vault never leaves your PC.
- **Logins, secure notes, cards and identities,** with folders, tags, favorites, custom fields, password history and a trash you can restore from.
- **Two-factor codes (TOTP):** paste a site's setup key and the app shows the rotating 6-digit code.
- **Password generator** with a strength meter.
- **Quick access (Ctrl + Shift + Space):** search, then press Enter to copy the password, Shift + Enter for the username, Alt + Enter for the 2FA code.
- **Backup & import:** encrypted backups you can restore on a new PC; import from Chrome, Edge, Brave, Firefox, Bitwarden or 1Password (CSV).
- **Safe copying:** copied passwords are cleared after 30 seconds and kept out of Windows clipboard history.
- **Auto-lock** after inactivity, when you lock Windows, or when the PC sleeps.

### Browser extension (Chrome, Edge, Brave)

Fills your logins into websites, and only on the site each login belongs to.

1. In Clipboard Panel: **Password vault → Settings → Browser extension**, turn it on, and click **Open extension folder**.
2. In your browser, open `chrome://extensions` (or `edge://extensions` / `brave://extensions`), turn on **Developer mode**, click **Load unpacked**, and pick that folder.
3. Click the padlock icon in the toolbar, press **Connect**, and approve the browser in Clipboard Panel (the codes must match).

Then use the padlock icon, or press **Ctrl + Shift + L** on a login page.

## Hotkeys

| Key | Action |
|---|---|
| **Alt + C** | Open the clipboard |
| **Alt + S** | Take a screenshot of an area |
| **Alt + Space** | Search apps and files |
| **Ctrl + Shift + Space** | Password quick access |
| **Alt + V** | Open the password vault |
| **Esc** | Close the panel |

## Install

1. Go to the **[download page](https://github.com/haseebs92/WinEssentials/releases/latest)**.
2. Download `Clipboard-Panel-Setup-<version>.exe` and run it. It installs in a few seconds without asking for admin rights.
3. If Windows says **"Windows protected your PC"**, click **More info → Run anyway**. This appears because the installer isn't code-signed.

Clipboard Panel then runs from the system tray. Right-click the tray icon to quit.

Requires Windows 10 or 11 (64-bit).
