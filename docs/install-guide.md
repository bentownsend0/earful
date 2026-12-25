# Installing Riplay (for Ben)

You install it once. After that it updates itself.

## Install on his PC

1. On your Mac, use the installer path `npm run sign-release` printed as verified, and copy that file to a USB stick. Don't download it on his PC: until Riplay is installed, nothing checks that the file on GitHub is yours. If that copy is gone (it sits in a temp folder), run `npm run verify-installer -- v<version>` on your Mac. It downloads the published `latest.yml`, `latest.yml.sig` and installer, checks the signature with the public Release key built into your checkout, checks the signed version matches the tag, and checks the installer's SHA-512 against the signed manifest. Use only the file it prints after `Verified:`. If it prints an error, don't install anything.
2. On his PC, run it from the USB stick. Windows SmartScreen says "Windows protected your PC" because the installer isn't signed. Click **More info**, then **Run anyway**.
3. It installs without asking anything and puts a **Riplay** shortcut on the desktop and in the Start menu. Windows doesn't ask for an admin password because it installs for his user account only.

## Install on your Mac

1. Use the dmg path `npm run sign-release` printed as verified. If that copy is gone, run `npm run verify-installer -- v<version> --mac`. It checks the published dmg and zip against the signed `latest-mac.yml` and prints the dmg after `Verified:`. Don't open a dmg downloaded any other way.
2. Open the dmg, drag Riplay to Applications, then eject the dmg.
3. Open Riplay from Applications. macOS says it can't check Riplay for malicious software, because it isn't notarised. Click **Done**, open System Settings → Privacy & Security, scroll down and click **Open Anyway** next to Riplay, then confirm. You only do this once.
4. Updates install the same way as on Windows: three days after Riplay first sees a release, it downloads and checks it in the background, then swaps it in when you close Riplay (close button or Cmd+Q). The next open has no prompt. Errors go to `~/Library/Application Support/Riplay/update.log`.

## Check it works

1. Open Riplay from the desktop.
2. Paste a short song link, for example `https://soundcloud.com/forss/flickermood`, and click **Convert to MP3**.
3. Click **Play** when it says Saved. The file is in `Music\Riplay`.
4. Try a YouTube link too. YouTube changes often. Riplay checks for a newer download engine every time it opens (a conversion waits up to a minute for that check), so the first launch can be slow.
5. Print [how-to.html](how-to.html) (open it in a browser, then Ctrl + P) and leave it by the PC.

## When something breaks

- On the error screen he can click **Copy details for whoever helps you** and paste the result into an email to you.
- Most YouTube breakages fix themselves once yt-dlp ships a fix, usually within days: close Riplay and open it again later so it picks up the new engine.
- To ship an app fix:
  1. Bump `version` in `package.json`, merge to `main`, then pull `main` on your Mac and check it's the code you expect.
  2. Tag that commit locally and push the tag (`git tag v0.1.1 && git push origin v0.1.1`). The tag must be on the commit with the version bump.
  3. Approve the **release** deployment on the workflow run in GitHub Actions. It creates a draft release.
  4. Optionally run `npm run sign-release -- v0.1.1 --sign-only` first. It does every check and uploads the signatures but leaves the release as a draft. Then run `npm run sign-release -- v0.1.1` on your Mac. It downloads the draft's installer, Mac zip and dmg and both manifests (`latest.yml`, `latest-mac.yml`), checks GitHub's build attestations prove they were built by this repo's release workflow from your local tag's commit, checks each manifest's version and every file's size and hash, signs both manifests with the Release key and publishes the draft (ADR 0005). It refuses a release that's already published.
  5. Run `npm run verify-installer -- v0.1.1` and `npm run verify-installer -- v0.1.1 --mac` to check the files people can now download from the published release.
  6. His copy checks each time it opens. Three days after it first sees the release, a launch downloads and checks it in the background. If that finishes before he closes Riplay, it installs on close; otherwise it tries again next time.
- Keep a backup of `~/.config/riplay/release-key.pem` in your password manager. If it's lost, his copy can't update and Riplay has to be reinstalled by hand.
- If an update doesn't arrive, first check it's been more than three days since his copy first saw it and that the release has `latest.yml.sig`. Errors (bad signature, failed download, hash mismatch) go to `%APPDATA%\Riplay\update.log`. The three-day wait itself isn't logged.
- To uninstall: Settings → Apps → Riplay → Uninstall. His converted files stay in `Music\Riplay`.
