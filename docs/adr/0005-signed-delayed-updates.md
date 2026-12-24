# 0005. Signed, delayed, approved updates

Date: 2026-12-24. Status: accepted. Amends 0004.

## Context

Under ADR 0004, the user's copy installs anything published as a GitHub Release on bentownsend0/riplay. Anyone who takes over that account, or a token with write access, could ship them an installer. 2FA is on. The installer stays unsigned, because Windows code signing costs money (ADR 0004).

## Decision

- **Release key.** An Ed25519 key pair. The private half lives only on Ben's Mac at `~/.config/riplay/release-key.pem` (backed up in his password manager) and never goes to GitHub. The public half is built into Riplay (`src/trust.js`).
- **Draft, then sign.** The Release workflow's publish job runs in the `release` GitHub Environment, which needs Ben's approval and only accepts `v*` tags. The build job attests build provenance (Sigstore) for the installer and `latest.yml`, then the publish job creates a draft release. Ben runs `npm run sign-release -- vX.Y.Z` on a tag he made locally from a commit he reviewed. The script refuses anything but a draft, checks the provenance ties both files to the Release workflow at that commit, checks the installer matches the sha512 in `latest.yml`, signs `latest.yml`, uploads `latest.yml.sig` and publishes the release.
- **Riplay checks before installing.** On launch it reads the latest release and verifies `latest.yml.sig` against the built-in key. `latest.yml` must parse strictly as one offline installer, with no web packages and no admin elevation. It skips the release if the version isn't newer, or if this PC first saw that signed installer hash under 3 days ago (stored in `update-seen.json` in Riplay's user data). The release date isn't used, because assets on an old release can be swapped. Only then does it download the signed installer from that release (streamed, size-capped). It hashes it and, only if the hash matches the signed sha512, starts it silently (`--updated /S`, no elevation) when Riplay closes. Riplay does this itself rather than through electron-updater, which fetched a second, unsigned copy of `latest.yml` and could fall back to elevation.

## Consequences

- A stolen GitHub login or token alone can't update the user's copy. It can't publish without approval, and anything it publishes fails the signature check.
- Publishing takes a manual step on Ben's Mac, and fixes install at least 3 days after publishing, on the first close after a launch past the wait.
- **If the Release key is lost,** installed copies can never update again. Riplay would have to be reinstalled by hand with a new key, so the backup matters.
- **Remaining risk:** someone who has both the key (Ben's Mac or his password manager) and the GitHub account can ship an update. The 3-day wait gives Ben time to spot a release he didn't make and delete it.
- **First install** happens before any built-in key exists, so it uses the installer `sign-release` verified on Ben's Mac, carried over on a USB stick, not a download on the user's PC. `npm run verify-installer` re-checks a published release's installer if that copy is gone.
- The wait trusts the PC's clock. Someone who can change that clock already controls the PC.
- Update failures go to `update.log` in Riplay's user data, kept under 100 KB.
- yt-dlp's own `-U` self-update (ADR 0003) is not covered. It trusts yt-dlp's GitHub releases over HTTPS.
