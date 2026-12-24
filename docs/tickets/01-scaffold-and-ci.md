# 01. Scaffold and CI

- Electron app skeleton: `main.js`, `preload.js`, `renderer/`.
- `npm test` runs unit tests with `node:test`.
- GitHub Actions on `windows-latest` runs the tests on every push.

Done when CI is green on a push to `main`.
