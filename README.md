# Riplay

A small Windows and Mac (Apple Silicon) app that turns a video or song link into an audio file. Paste a link from YouTube, Vimeo, SoundCloud or any other site [yt-dlp](https://github.com/yt-dlp/yt-dlp) supports. Pick MP3 or another format, and the file lands in `Music\Riplay`.

Made for one person, so it does one thing and keeps the screen simple.

## Install

Don't download the installer from Releases and run it as-is. It isn't code-signed, and nothing checks it until Riplay is installed. Follow [docs/install-guide.md](docs/install-guide.md): check the installer with `npm run verify-installer` on a trusted machine, then copy it to the PC on a USB stick. On a Mac, use the dmg `npm run verify-installer -- vX.Y.Z --mac` checks. Riplay checks every update after that.

## Develop

```sh
npm ci
npm start            # runs from source; needs yt-dlp, ffmpeg and deno on PATH
npm test             # unit tests
npm run e2e          # Playwright drives the real app (needs network)
npm run dist         # fetches the Windows engine and builds the installer
npm run dist:mac     # fetches the Mac engine and builds the Apple Silicon zip and dmg
```

CI builds the installer on a Windows runner, installs it silently and runs the end-to-end tests against the installed app. `npm run rehearse-mac-update` builds test versions locally and checks a Mac update installs after Cmd+Q and after the close button. Pushing a `v*` tag builds a draft release after approval. Ben signs and publishes it with `npm run sign-release -- vX.Y.Z`. Installed copies only install signed releases, 3 days after they first see them (ADR 0005).

Decisions live in [docs/adr](docs/adr), terms in [docs/glossary.md](docs/glossary.md) and work in [docs/tickets](docs/tickets).
