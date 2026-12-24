# 06. Windows end-to-end test

- CI installs the built `Setup.exe` silently, launches Earful with Playwright, converts a real Link and checks the file exists.
- Screenshots of each state are uploaded as a CI artifact.
- YouTube is tried but allowed to fail, since GitHub's IPs are often blocked.

Done when the e2e job passes and screenshots look right.
