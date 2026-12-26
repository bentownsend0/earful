# 18. Fix the song name

- On the done screen for a single song, show the artist and title in two text boxes, filled in with what Riplay saved, with a **Save name** button. Leave the artist box empty when the song has none.
- Saving renames the file to "Artist - Title" (or just "Title"), using the same safe-name and free-name rules as a Conversion, and rewrites the artist and title tags without re-encoding (ffmpeg `-c copy`). Cover art and the other tags are kept.
- Riplay refers to the song by index, as Play does. Main checks the file is still a song in the Riplay folder before touching it.
- If the new name is taken, use the next free name, as a Conversion does. If renaming fails, keep the old file and name, and say so in plain words.
- Recent songs shows the new name.
- Not for Playlists or Album chapters. Their done screen stays as it is.
- Unit tests cover the name built from artist and title, empty and unsafe input, and the ffmpeg args. The e2e test converts a song, changes its name, checks the file name and tags, and checks Recent songs.

Done when a badly named song can be put right on the done screen, without opening Finder or Explorer.
