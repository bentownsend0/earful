# 10. Mac build

Part of ADR 0006.

- `scripts/fetch-engine.mjs` takes `--platform win|mac`. Pin arm64 `yt-dlp_macos`, ffmpeg, ffprobe and Deno (`aarch64-apple-darwin`) by version and SHA-256. Pick an ffmpeg source that publishes checksums, and say which one in ADR 0003.
- electron-builder `mac` config: arm64 `zip` and `dmg`, ad-hoc signed, app icon. `npm run dist:mac`.
- On Mac, copy the bundled yt-dlp to user data on first run (and when the bundled one is newer), then run and `-U` update that copy. Only trust a copy and folders (up to his home folder) Ben owns, that aren't symlinks, and that no mode bit or ACL lets anyone else write to. Never `-U` the bundled file.
- CI: a `macos-latest` job runs the unit tests and the e2e suite against the packaged Mac app.

Done when the dmg built on Ben's Mac installs (drag to Applications, eject, open it from Applications, then Open Anyway when macOS blocks it), converts a YouTube and a SoundCloud link, and CI is green on both platforms.

## Outcome

Built in PR #5. CI runs the unit and e2e tests on `windows-latest` and `macos-latest`, and both passed. Ben installed the v0.2.0 dmg from the release on his Mac, opened it with Open Anyway, and reported that it works.
