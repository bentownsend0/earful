# 14. Tidy song names

- Remove clutter from the title before it's used for the file name and the title tag: `(Official Video)`, `(Official Music Video)`, `(Official Audio)`, `(Lyrics)`, `(Lyric Video)`, `(Visualizer)`, `[HD]`, `[4K]`, `(HQ)`, `(Audio)` and close variants, in round or square brackets, matched case-insensitively.
- Keep anything else in brackets, such as `(Live)`, `(Remastered 2011)`, `(feat. …)` or `(Acoustic)`. They tell songs apart.
- If the title has no " - " and the site gives an artist (YouTube Music and SoundCloud usually do), name the file `Artist - Title`.
- Use yt-dlp's `--replace-in-metadata` so the file name and the embedded tags match. Keep the rules in `src/engine.js` with the other args.
- If tidying would leave the title empty, keep the original title.
- Unit tests use a list of real-looking titles, with the expected name for each, including ones that must not change.

Done when "Artist - Song (Official Video) [HD]" saves as "Artist - Song.mp3", "Artist - Song (Live)" keeps "(Live)", and a playlist's songs still save in order with no clashes.
