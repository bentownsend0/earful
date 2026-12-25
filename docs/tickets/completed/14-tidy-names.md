# 14. Tidy song names

- Remove clutter from the title before it's used for the file name and the title tag: `(Official Video)`, `(Official Music Video)`, `(Official Audio)`, `(Lyrics)`, `(Lyric Video)`, `(Visualizer)`, `[HD]`, `[4K]`, `(HQ)`, `(Audio)` and close variants, in round or square brackets, matched case-insensitively.
- Keep anything else in brackets, such as `(Live)`, `(Remastered 2011)`, `(feat. …)` or `(Acoustic)`. They tell songs apart.
- If the title has no " - " and the site gives an artist (YouTube Music and SoundCloud usually do), name the file `Artist - Title`.
- Use yt-dlp's `--replace-in-metadata` so the file name and the embedded tags match. Keep the rules in `src/engine.js` with the other args.
- If tidying would leave the title empty, keep the original title.
- Unit tests use a list of real-looking titles, with the expected name for each, including ones that must not change.

Done when "Artist - Song (Official Video) [HD]" saves as "Artist - Song.mp3", "Artist - Song (Live)" keeps "(Live)", and a playlist's songs still save in order with no clashes.

## Outcome

`NAME_ARGS` in `src/engine.js` uses `--replace-in-metadata` to tidy the title tag, then `--parse-metadata` to set `named`, which the output template uses. Clutter is only removed after other text, so a title is never emptied. `tidyTitle` runs the same patterns in JavaScript for the unit tests. Checked against real links: "Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)" saves without "(Official Video)", and SoundCloud's "Flickermood" saves as "Forss - Flickermood". A 3-song playlist saved in order as "Forss - City Ports", "Forss - Soulhack" and "Forss - Funk for Nerds". YouTube only gives an artist for some music videos, so most YouTube names come from the title alone.
