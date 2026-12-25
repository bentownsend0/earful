# 11. Mac releases, signed and verified

Part of ADR 0006. Needs ticket 10.

- Release workflow: a `macos-latest` build job that builds the zip, dmg and `latest-mac.yml`, attests all three and adds them to the same draft release.
- electron-builder's `latest-mac.yml` lists two files (zip and dmg), so it fails today's one-file rule. Accept exactly the zip and dmg of that version, and take `path` (the zip) as the update.
- `src/trust.js`: `readSigned` takes the platform and only accepts that platform's asset pattern. Tests show a signed Windows manifest is refused on Mac and the other way round.
- `sign-release` verifies the attestations for both platforms' files, checks every exe, zip and dmg against its manifest entry's size and sha512 before signing anything, signs `latest.yml` and `latest-mac.yml`, then publishes. Add `--sign-only`, which uploads the signatures but leaves the release as a draft. It prints the verified exe and dmg paths.
- `verify-installer -- vX.Y.Z --mac` checks the published dmg and zip against the signed `latest-mac.yml`.
- Install guide: Mac first install: drag to Applications, eject the dmg, open Riplay from Applications, then Open Anyway when macOS blocks it.

No public Mac release yet: the first one ships with the updater (ticket 12). Test the Mac signing against a draft release with `--sign-only`, or against the fake `gh`.

Done when a draft release with both platforms' files signs cleanly, a mismatched file is refused, and `verify-installer` passes for both.

## Outcome

Built in PR #6. The v0.2.0 draft release held both platforms' files. `sign-release -- v0.2.0 --sign-only` verified the attestations and signed it, then `sign-release -- v0.2.0` published it. `verify-installer` passed for the exe and, with `--mac`, for the dmg. `test/trust.test.js` covers the mismatched and wrong-platform files.
