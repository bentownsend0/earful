# 17. Album chapters

- When a single video has Chapters (a full album with a mark for each track), save each Chapter as its own song, automatically, with no question or setting.
- Only split a long video with several Chapters: at least 3 Chapters and at least 10 minutes long. A 4-minute song with "Intro" and "Chorus" marks is saved whole, as it is today.
- Name each song like any other: "Artist - Chapter title" when the video gives an artist, otherwise "Video title - Chapter title". Run Chapter titles through the same tidying as video titles (ticket 14), and strip a leading track number like "01." or "1 -".
- Tag each song with its track number and with the video title as the album. Every song gets the video's Cover art.
- Save the songs in Chapter order, numbered so they sort that way in a folder. Don't keep the whole-album file.
- Even volume (ticket 15) levels each song on its own.
- Progress says "Splitting into 12 songs" while the split runs. The done screen shows the count and Play opens the first song, the same as for a Playlist. Every song goes into Recent songs.
- A Playlist whose videos have Chapters is converted as today, one song per video. Splitting is only for a single video.
- Unit tests cover when to split (Chapter count and length), the names, and leading track numbers. The e2e test converts a real video with Chapters and checks the song count, the names, the track tags and the Cover art.

Done when pasting a full-album video gives one song per track, named and in order, with nothing to tick.
