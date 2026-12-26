# 20. Convert a list of Links

- Under the link box, add a text button **Convert several links**. It turns the box into a larger one taking one Link per line, with its own Paste button. **Convert one link** turns it back. One Link stays the default, and Riplay doesn't remember the choice.
- Convert the Links one after another, in the order given. Skip blank lines and repeats. Allow at most 50 Links.
- Check every line before starting. If some lines aren't Links, list them by line number and don't start.
- Look up every Link before converting. If any are Playlists, ask once for the whole list ("12 links, 40 songs in all"), the same way a Playlist is asked about today.
- Progress shows "Link 2 of 5" above the song's own progress. Cancel stops the whole list and keeps the songs already saved.
- If a Link fails, carry on with the rest. The done screen shows how many songs were saved, then lists the Links that didn't work, each with its plain reason, and a **Copy details** button.
- Format and Even volume apply to every Link. More options (ticket 19) is hidden while the list box is showing.
- Unit tests cover reading the list (blank lines, repeats, bad lines, the 50 limit). The e2e test converts two Links and one bad Link, and checks two songs are saved and one failure is listed.

Done when a list of songs from an email can be pasted once and converted without watching over it.
