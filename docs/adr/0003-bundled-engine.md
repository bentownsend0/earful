# 0003. Bundle yt-dlp, ffmpeg and Deno, and keep yt-dlp updated automatically

Date: 2026-12-24. Status: accepted.

## Context

`yt-dlp` supports YouTube, Vimeo, SoundCloud, Bandcamp and about a thousand other sites. `ffmpeg` turns the downloaded audio into MP3, M4A, WAV or FLAC. YouTube changes often, and an old `yt-dlp` stops working within weeks. He can't install or update tools himself.

## Decision

The installer ships `yt-dlp.exe`, `ffmpeg.exe`, `ffprobe.exe` and `deno.exe` in the app's resources. `scripts/fetch-engine.mjs` pins an exact version and SHA-256 digest for each, so the Engine CI tests is the one that ships. Upgrading the bundled Engine means editing those pins. Deno is there because YouTube makes `yt-dlp` solve JavaScript challenges, and `yt-dlp` needs a JavaScript runtime for that. Because the installer is per-user, the app folder is writable, so on every launch Riplay runs `yt-dlp -U` in the background. Riplay always runs yt-dlp with `--ignore-config --no-plugin-dirs`, so nothing else on the PC can change what it does. A Conversion started during that update waits for it to finish, with a time limit.

## Consequences

- Nothing to install besides Riplay.
- `yt-dlp` stays current without a new Riplay release.
- A Riplay update puts back the bundled `yt-dlp`, which the next launch updates again.
- We depend on the GitHub releases of `yt-dlp`, Deno and the BtbN `ffmpeg` builds being available at build time.
- The installer is bigger (around 200 MB) because of ffmpeg and Deno.
- The runtime `yt-dlp -U` trusts yt-dlp's own release process: the updater checks the publisher's checksum file, which sits on the same GitHub release. A compromised yt-dlp release would reach his PC without a Riplay release. We accept this, because a stale yt-dlp breaks YouTube within weeks, and he chose automatic updates.

## Mac (ADR 0006)

The Mac build bundles `yt-dlp_macos`, Deno for `aarch64-apple-darwin`, and ffmpeg and ffprobe from Martin Riedl's arm64 release builds (ffmpeg.martin-riedl.de), which publish a SHA-256 for each zip. They're pinned the same way, with `fetch-engine.mjs --platform mac`. The app bundle isn't writable, so Riplay runs and updates a copy of yt-dlp in its user data folder.
