# Installing Riplay (for Ben)

You install it once. After that it updates itself.

## Install

1. On his PC, open <https://github.com/bentownsend0/riplay/releases/latest> and download `Riplay-Setup-<version>.exe`.
2. Run it. Windows SmartScreen says "Windows protected your PC" because the installer isn't signed. Click **More info**, then **Run anyway**.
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
- To ship an app fix: merge to `main`, bump `version` in `package.json`, then tag and push (`git tag v0.1.1 && git push --tags`). The Release workflow publishes it. His copy downloads the update in the background and installs it when he closes Riplay.
- To uninstall: Settings → Apps → Riplay → Uninstall. His converted files stay in `Music\Riplay`.
