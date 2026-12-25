# 16. Recent songs

- The main screen lists the last 10 songs Riplay saved, newest first. Each row shows the song's name with **Play** and **Show in folder**, the same as on the done screen.
- Store the list in `recent.json` in user data: file paths and the time saved, nothing else. On Mac, read it only if it passes `oursAll`, and write it the same way as `update-seen.json` (temp file, `wx` and `0600`, then rename).
- Leave out songs whose file no longer exists. If the list is unreadable, show no list and start a new one. Don't show an error.
- Only open paths inside the Riplay folder, so a changed `recent.json` can't make Riplay open other files.
- Hide the list when it's empty, so a first launch looks the same as today.
- Unit tests cover adding, the 10-song limit, missing files and a damaged file. The e2e test converts a song, relaunches, and plays it from the list.

Done when a song converted yesterday can be played from Riplay's main screen without opening any folders.
