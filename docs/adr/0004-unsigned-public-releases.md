# 0004. Unsigned installer, public repo, silent self-update

Date: 2026-12-24. Status: accepted, amended by 0005.

## Context

Signing a Windows app costs about $10 a month (Azure Trusted Signing) or £100–300 a year (a certificate). Without signing, SmartScreen shows "Windows protected your PC" the first time the installer runs. Riplay's updater reads GitHub Releases, which needs either a public repo or a token shipped inside the app.

## Decision

Ship unsigned. Ben installs Riplay once and clicks past SmartScreen. The repo `bentownsend0/riplay` is public. The app checks Releases on launch, downloads updates in the background, and installs them when the app closes.

## Consequences

- No ongoing cost.
- He never sees an installer after the first one.
- If he ever reinstalls by himself he'll see the SmartScreen warning ("More info" → "Run anyway").
- Nothing secret may go in the repo.
- If Riplay is ever shared more widely, revisit signing.
- Without a signature, installed copies trust whatever lands in a GitHub Release. To keep that narrow, the release build runs read-only, only a separate job can publish, the tag must match `package.json`, and a ruleset lets only repo admins create `v*` tags. Anyone who takes over the bentownsend0 account could still ship him an update, so that account needs 2FA. ADR 0005 closes that gap with a Release key and a 3-day wait.
