# 0002. Build with Electron

Date: 2026-12-24. Status: accepted.

## Context

The UI has to look polished and be easy for someone in their 60s. We need a one-click Windows installer and silent self-update from GitHub Releases. The options were Electron, Tauri, or Python with a native toolkit.

## Decision

Use Electron, with `electron-builder` for the NSIS installer and `electron-updater` for updates (updates are now handled by Riplay itself, see ADR 0005). The UI is plain HTML, CSS and JavaScript with no framework or bundler.

## Consequences

- The UI can look as good as any web page, and fonts ship inside the app.
- The installer is about 100 MB. That doesn't matter for one PC.
- Updater and installer are mature and widely used.
- Moving to Tauri later would mean rewriting `main.js` in Rust; the renderer files would carry over.
