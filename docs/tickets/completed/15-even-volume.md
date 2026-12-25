# 15. Even volume (optional)

- Add a checkbox under the Formats: **Make every song the same volume**. It's off by default. Riplay remembers the choice between launches.
- When it's on, run ffmpeg's `loudnorm` filter (about -14 LUFS, true peak -1 dB) on the audio as part of the conversion. That means re-encoding, so an M4A that would otherwise be copied as-is gets converted, and WAV and FLAC stop being exact copies of the online audio. Mention this in the checkbox's hint text in plain words.
- Use single-pass `loudnorm` unless a test shows two-pass is clearly better. Two passes take twice as long, which matters for long Playlists.
- Progress still shows the converting step while the filter runs.
- Unit tests cover the args with the box on and off. The e2e test converts a quiet clip and a loud clip with the box on, and checks the two end up within 1 LU of each other.

Done when two songs that sounded far apart in volume play at about the same volume with the box ticked, and nothing changes with it unticked.

## Outcome

The levelling runs as its own ffmpeg step after yt-dlp, not as a yt-dlp postprocessor argument. yt-dlp skips its conversion when the site's stream is already in the chosen Format, so SoundCloud's AAC stream saved as M4A was never levelled. `engine.levelArgs` re-encodes with the Format's encoder at 44.1 kHz and copies the Cover art and tags. Riplay runs it on each song in turn, and progress shows "Making the volume even" (with "Song 2 of 5:" for a Playlist). If ffmpeg fails on a song, that song is kept un-levelled. The choice is stored in the page's `localStorage`. Real SoundCloud conversions in all four Formats came out at -13.9 LUFS with Cover art and tags kept, against -12.0 for the original. A unit test levels a quiet and a loud tone (more than 20 LU apart) to within 1 LU, and skips when the Engine isn't fetched. The e2e test ticks the box, checks the result is -14 ±1 LUFS with Cover art, and checks the box is still ticked after a relaunch. The how-to sheet mentions the box.
