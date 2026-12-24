# Earful spec

Earful turns a Link from YouTube, Vimeo, SoundCloud or similar sites into an audio file on a Windows PC. It's built for one person in their 60s: capable, not technical.

## The flow

1. Open Earful. If the clipboard holds a Link, it's already in the box.
2. Pick a Format. MP3 is selected; M4A, WAV and FLAC sit under "Other formats".
3. Press **Convert to MP3**. If the Link is a Playlist, Earful asks "Convert all 23 songs?" first.
4. A tuning-dial progress bar shows how far along it is, with plain status text. **Cancel** stops it.
5. When it's done: **Play**, **Show in folder**, **Convert another**.
6. Errors say what went wrong and what to try, with **Copy details** for whoever is helping.

Files go to the Converted folder (`Music\Converted`) at the best quality the Format allows.

## Non-goals

Sign-in, hosting, macOS builds, trimming, editing tags, a download history.

## Decisions

See `docs/adr/`. Terms: `docs/glossary.md`.
