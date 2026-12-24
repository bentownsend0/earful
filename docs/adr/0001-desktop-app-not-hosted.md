# 0001. Desktop app on his PC, not a hosted website

Date: 2026-12-24. Status: accepted.

## Context

Earful is for one non-technical person on a Windows PC. Pulling audio from YouTube needs `yt-dlp` running somewhere. YouTube blocks most cloud and datacenter IP addresses with "Sign in to confirm you're not a bot", so a hosted converter breaks often and needs cookies or paid proxies to keep working. A home server behind a tunnel would work but needs an always-on machine.

## Decision

Earful is a desktop app installed on his PC. Conversions run locally from his home IP address. There is no server and no sign-in.

## Consequences

- YouTube treats requests like ordinary home traffic, so blocking is rare.
- No hosting cost, no accounts, no attack surface on the internet.
- Fixes reach him only through the app's self-update (see [0004](0004-unsigned-public-releases.md)).
- We can't test on his exact machine; CI runs on Windows instead.
