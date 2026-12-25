# 05. Installer and self-update

- `scripts/fetch-engine.mjs` downloads `yt-dlp.exe` and `ffmpeg.exe` into `engine/` for packaging.
- `electron-builder` NSIS one-click, per-user installer with desktop and Start menu shortcuts and an app icon.
- Riplay checks GitHub Releases on launch and installs on quit (originally `electron-updater`; replaced by ADR 0005).
- Release workflow: pushing a `v*` tag builds and publishes the installer to GitHub Releases.

Done when a tagged release publishes `Riplay-Setup-x.y.z.exe` and `latest.yml`. The first real update (v0.1.1 over v0.1.0) is the end-to-end check of ADR 0005's install-on-close handoff on Windows.

## Outcome

v0.1.0 was tagged on 851c60b and published with `Riplay-Setup-0.1.0.exe`, its blockmap, `latest.yml` and `latest.yml.sig`. `sign-release` verified the build attestations against the local tag, signed and published it, and `verify-installer` checked the published files. The v0.1.1-over-v0.1.0 handoff check on Windows is still to do with the first real update.
