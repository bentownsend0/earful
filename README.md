# Riplay

A small Windows app that turns a video or song link into an audio file. Paste a link from YouTube, Vimeo, SoundCloud or any other site [yt-dlp](https://github.com/yt-dlp/yt-dlp) supports. Pick MP3 or another format, and the file lands in `Music\Riplay`.

Made for one person, so it does one thing and keeps the screen simple.

## Install

Download `Riplay-Setup-<version>.exe` from [Releases](https://github.com/bentownsend0/riplay/releases/latest) and run it. The installer isn't signed, so Windows SmartScreen will warn you. Click **More info**, then **Run anyway**. Riplay updates itself after that.

See [docs/install-guide.md](docs/install-guide.md).

## Develop

```sh
npm ci
npm start            # runs from source; needs yt-dlp, ffmpeg and deno on PATH
npm test             # unit tests
npm run e2e          # Playwright drives the real app (needs network)
npm run dist         # fetches the Windows engine and builds the installer
```

CI builds the installer on a Windows runner, installs it silently and runs the end-to-end tests against the installed app. Pushing a `v*` tag builds a draft release after approval. Ben signs and publishes it with `npm run sign-release -- vX.Y.Z`. Installed copies only install signed releases, 3 days after they first see them (ADR 0005).

Decisions live in [docs/adr](docs/adr), terms in [docs/glossary.md](docs/glossary.md) and work in [docs/tickets](docs/tickets).
