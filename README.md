# Earful

A small Windows app that turns a video or song link into an audio file. Paste a link from YouTube, Vimeo, SoundCloud or any other site [yt-dlp](https://github.com/yt-dlp/yt-dlp) supports. Pick MP3 or another format, and the file lands in `Music\Converted`.

Made for one person, so it does one thing and keeps the screen simple.

## Install

Download `Earful-Setup-<version>.exe` from [Releases](https://github.com/bentownsend0/earful/releases/latest) and run it. The installer isn't signed, so Windows SmartScreen will warn you. Click **More info**, then **Run anyway**. Earful updates itself after that.

See [docs/install-guide.md](docs/install-guide.md).

## Develop

```sh
npm ci
npm start            # runs from source; needs yt-dlp, ffmpeg and deno on PATH
npm test             # unit tests
npm run e2e          # Playwright drives the real app (needs network)
npm run dist         # fetches the Windows engine and builds the installer
```

CI builds the installer on a Windows runner, installs it silently and runs the end-to-end tests against the installed app. Pushing a `v*` tag publishes a release, which installed copies pick up on their next launch.

Decisions live in [docs/adr](docs/adr), terms in [docs/glossary.md](docs/glossary.md) and work in [docs/tickets](docs/tickets).
