# 02. Conversion engine

- `src/engine.js`: build `yt-dlp` arguments per Format, parse progress lines, map errors to plain messages.
- Main process runs Conversions, reports progress over IPC, supports Cancel (kills the whole process tree on Windows).
- Probe the Link first to get the title and spot Playlists.
- Run `yt-dlp -U` on launch; a Conversion waits for it (max 60s).
- Unit tests for argument building, progress parsing and error mapping.

Done when a real Link converts to MP3 on a dev machine and the tests pass.
