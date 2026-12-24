# Installing Riplay (for Ben)

You install it once. After that it updates itself.

## Install

1. On your Mac, use the installer `npm run sign-release` printed as verified, and copy it to a USB stick. Don't download it on his PC: until Riplay is installed, nothing checks that the file on GitHub is yours. If that copy is gone, run `npm run verify-installer -- v<version>` on your Mac. It downloads the published installer, checks the signed `latest.yml` with the Release key in your checkout, and prints the verified file's path.
2. On his PC, run it from the USB stick. Windows SmartScreen says "Windows protected your PC" because the installer isn't signed. Click **More info**, then **Run anyway**.
3. It installs without asking anything and puts an **Riplay** shortcut on the desktop and in the Start menu. Windows doesn't ask for an admin password because it installs for his user account only.

## Check it works

1. Open Riplay from the desktop.
2. Paste a short song link, for example `https://soundcloud.com/forss/flickermood`, and click **Convert to MP3**.
3. Click **Play** when it says Saved. The file is in `Music\Riplay`.
4. Try a YouTube link too. YouTube changes often. Riplay updates its download engine every time it opens, so give it a minute on first launch.
5. Print [how-to.html](how-to.html) (open it in a browser, then Ctrl + P) and leave it by the PC.

## When something breaks

- On the error screen he can click **Copy details for whoever helps you** and paste the result into an email to you.
- Most YouTube breakages fix themselves: close Riplay, wait a day, then open it again so the engine updates.
- To ship an app fix:
  1. Bump `version` in `package.json`, merge to `main`, then pull `main` on your Mac and check it's the code you expect.
  2. Tag that commit locally and push the tag (`git tag v0.1.1 && git push origin v0.1.1`). The tag must be on the commit with the version bump.
  3. Approve the **release** deployment on the workflow run in GitHub Actions. It creates a draft release.
  4. Run `npm run sign-release -- v0.1.1` on your Mac. It checks GitHub built the draft from your tagged commit, signs it with the Release key and publishes it (ADR 0005). It refuses a release that's already published.
  5. His copy checks each time it opens. Three days after it first sees the release, the next launch downloads it in the background and installs it when he closes Riplay.
- Keep a backup of `~/.config/riplay/release-key.pem` in your password manager. If it's lost, his copy can't update and Riplay has to be reinstalled by hand.
- If an update doesn't arrive, `%APPDATA%\Riplay\update.log` says why.
- To uninstall: Settings → Apps → Riplay → Uninstall. His converted files stay in `Music\Riplay`.
