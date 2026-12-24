# 05. Installer and self-update

- `scripts/fetch-engine.mjs` downloads `yt-dlp.exe` and `ffmpeg.exe` into `engine/` for packaging.
- `electron-builder` NSIS one-click, per-user installer with desktop and Start menu shortcuts and an app icon.
- `electron-updater` checks GitHub Releases on launch and installs on quit.
- Release workflow: pushing a `v*` tag builds and publishes the installer to GitHub Releases.

Done when a tagged release publishes `Riplay-Setup-x.y.z.exe` and `latest.yml`.
