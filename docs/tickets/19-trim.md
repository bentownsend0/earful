# 19. Trim the start and end

- Add a **More options** section, closed by default, under Even volume. Inside it, two optional boxes: **Start at** and **End at**, taking times like `0:45` or `1:02:30`.
- Riplay trims the song after downloading, with its own ffmpeg step like Even volume, re-encoding to the chosen Format and keeping the Cover art and tags. Trimming happens before Even volume.
- Leaving both boxes empty changes nothing. Leaving one empty means the start or end of the video.
- Check the times before starting. A time Riplay can't read, or an end that isn't after the start, shows a plain message by the box, the same way a bad link does. An end past the song's length means the end of the song.
- Trimming is for a single video. For a Playlist, say it can't be trimmed and convert it whole. With times set, Album chapters (ticket 17) don't split the video.
- The boxes are cleared after each Conversion, so a trim isn't applied to the next link by mistake.
- Progress says "Trimming the song" while it runs.
- Unit tests cover reading times and the ffmpeg args. The e2e test trims a song and checks its length with ffprobe, and checks a bad time is refused.

Done when a video with talking before the song can be saved as just the song.
