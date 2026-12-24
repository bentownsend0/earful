# Glossary

Use these words in code, UI copy, tickets and docs.

| Term | Meaning | Avoid |
|---|---|---|
| **Link** | The web address of a video or song page the user pastes in. | URL (in UI copy), source, input |
| **Conversion** | One run of Riplay turning a Link into audio files, from Convert to done. | job, task, download, rip |
| **Format** | The audio file type a Conversion produces: MP3 (default), M4A, WAV or FLAC. | codec, extension, output type |
| **Riplay folder** | `Music\Riplay` on the user's PC, where every file is saved. | output dir, downloads |
| **Playlist** | A Link that points to more than one song. Riplay asks before converting all of them. | album, set, collection (in code) |
| **Engine** | The bundled `yt-dlp` and `ffmpeg` programs that do the actual work. | backend, binaries (in UI copy) |
| **Release key** | The Ed25519 key on Ben's Mac that signs each release. Riplay installs only updates signed with it. | signing cert, code signing (that's Windows Authenticode, which Riplay doesn't use) |
