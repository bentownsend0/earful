# 09. Make updates harder to hijack

Today an update reaches the user's PC if it's a GitHub Release on bentownsend0/riplay. Anyone who takes over that account, or a token with write access, can ship him an installer. 2FA is on, so these changes cover what's left.

- **Offline release signing.** Keep a signing key on Ben's machine only, never in GitHub. Ben signs `latest.yml` (which holds the installer's sha512) after CI builds it. Riplay ships with the public key and refuses an update whose signature doesn't check out. A stolen GitHub login alone can no longer push an update.
- **Approval gate on publishing.** Put the publish job behind a GitHub Environment that needs Ben's approval. A pushed tag or a leaked workflow token can't publish on its own.
- **Three-day wait.** Riplay only installs a release that's been public for at least 3 days. That gives Ben time to notice a release he didn't make and delete it before it reaches the user.
- Update ADR 0004 to describe the new trust chain and the remaining risk: losing the signing key, or someone taking both the key and the GitHub account.

Not doing yet: checking yt-dlp's GPG signature on `-U`, and moving Ben's account to a hardware key or passkey and revoking old tokens. Both are worth doing; they sit outside this ticket.

Done when an unsigned or tampered `latest.yml` is refused in a test, a release under 3 days old is skipped, publishing waits for approval, and the security review passes.

## Outcome

Built as described in ADR 0005.
- **Tests:** `test/trust.test.js` covers tampered, unsigned and ambiguous `latest.yml`, the 3-day wait and older versions. The sign script was tested against a stand-in `gh`: it refuses a mismatched installer or tag.
- **Review changes:** the wait counts from when the user's PC first sees the signed installer, not the release date. `sign-release` only signs drafts, and only after checking GitHub's build provenance ties the files to a tag Ben made locally.
- **Approval:** the `release` environment needs bentownsend0's approval and only accepts `v*` tags.
- **Release key:** generated on Ben's Mac. Backed up in the password manager.
