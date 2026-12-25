# 12. Mac self-update

Part of ADR 0006. Needs ticket 11.

- On Mac, `selfUpdate` reads `latest-mac.yml` and its `.sig`, downloads the signed zip (size-capped) and checks its sha512.
- Unpack it with `ditto -x -k` into a staging folder in user data that passes the same ownership and ACL checks as the engine copy. Not `/Applications`: every admin account can write there. Skip and log if user data and the installed app are on different volumes. Check it holds exactly one `Riplay.app` whose version matches the manifest, that `codesign --verify --deep --strict` passes, and record its CDHash.
- Remove the Windows-only gate on `selfUpdate` in `main.js` once the Mac path works. Staging uses the same `oursAll` check, home folder included.
- Hook `before-quit`, so the red close button and Cmd+Q both start the install.
- At quit, a detached helper waits for Riplay to exit, requires the same CDHash and a passing `codesign --verify --deep --strict` again, swaps it with the installed app in one atomic step (`renamex_np` with `RENAME_SWAP`, a tiny C helper built in CI), then deletes the old one. If any check fails, leave the installed app alone and log to `update.log`.
- Tests cover the unpack check, the re-check at quit, the swap and a refused swap, using a fake bundle in a temp folder.
- Rehearse first: a locally built test version upgrades to a newer test version (shortened wait, test feed) from a Finder launch, after both the close button and Cmd+Q. Only then release v0.2.0, the first public Mac build, with this updater.

Done when v0.2.1 installs over v0.2.0 on Ben's Mac after the 3-day wait (or a test build with a shortened wait), both after the close button and after Cmd+Q. Riplay must then open from Finder with no Gatekeeper prompt, and the security review must pass.

## Outcome

Built in PR #6, after three rounds of security review. `scripts/rehearse-mac-update.mjs` upgraded a test build to a newer one with a shortened wait, from a Finder launch, after both the close button and Cmd+Q. The new app opened with a valid signature and no quarantine, and the update folder was left empty. v0.2.0 shipped with this updater. The first real update (v0.2.1 over v0.2.0 after the 3-day wait) is still to come. If it fails, the reason is in `~/Library/Application Support/Riplay/update.log`.
