# 0004. Unsigned installer, public repo, silent self-update

Date: 2026-12-24. Status: accepted.

## Context

Signing a Windows app costs about $10 a month (Azure Trusted Signing) or £100–300 a year (a certificate). Without signing, SmartScreen shows "Windows protected your PC" the first time the installer runs. `electron-updater` reads GitHub Releases, which needs either a public repo or a token shipped inside the app.

## Decision

Ship unsigned. Ben installs Earful once and clicks past SmartScreen. The repo `bentownsend0/earful` is public. The app checks Releases on launch, downloads updates in the background, and installs them when the app closes.

## Consequences

- No ongoing cost.
- He never sees an installer after the first one.
- If he ever reinstalls by himself he'll see the SmartScreen warning ("More info" → "Run anyway").
- Nothing secret may go in the repo.
- If Earful is ever shared more widely, revisit signing.
