# 13. Cover art

- Add `--embed-thumbnail` to `convertArgs`, so the video's thumbnail becomes the song's Cover art. Convert WebP thumbnails to JPEG first (`--convert-thumbnails jpg`), because MP3 players and car stereos often can't show WebP.
- WAV can't hold Cover art, so leave the flag off for WAV. Check that MP3, M4A and FLAC all get it with the bundled Engine on both platforms.
- YouTube thumbnails are 16:9 and often letterboxed. Crop them to the centre square with an ffmpeg `crop` filter on the thumbnail conversion, so phones don't show black bars.
- If a site has no thumbnail, or embedding fails, still save the song without Cover art. Never fail a Conversion over Cover art.
- Unit tests cover the args for each Format. The e2e test checks that a converted MP3 has an embedded picture (`ffprobe` shows an attached picture stream).

Done when an MP3 converted from YouTube shows square Cover art in Finder or Explorer and on an iPhone, and a WAV Conversion still works.

## Outcome

`convertArgs` adds `--embed-thumbnail` and `--convert-thumbnails jpg` for MP3, M4A and FLAC, and crops converted thumbnails to the middle square. YouTube's WebP thumbnails get cropped. SoundCloud's thumbnails are already square JPEGs, so they aren't converted or cropped. An old 4:3 YouTube thumbnail with black bars keeps the bars after cropping. Riplay already keeps a finished song even when yt-dlp reports a later error, so a failed embed still saves the song without Cover art. The e2e tests check for Cover art in the SoundCloud MP3 and FLAC and for square art in the YouTube MP3. A 3-song SoundCloud playlist converted to M4A got 600×600 art on every song. Still to check by eye: the art on an iPhone.
