# 15. Even volume (optional)

- Add a checkbox under the Formats: **Make every song the same volume**. It's off by default. Riplay remembers the choice between launches.
- When it's on, run ffmpeg's `loudnorm` filter (about -14 LUFS, true peak -1 dB) on the audio as part of the conversion. That means re-encoding, so an M4A that would otherwise be copied as-is gets converted, and WAV and FLAC stop being exact copies of the online audio. Mention this in the checkbox's hint text in plain words.
- Use single-pass `loudnorm` unless a test shows two-pass is clearly better. Two passes take twice as long, which matters for long Playlists.
- Progress still shows the converting step while the filter runs.
- Unit tests cover the args with the box on and off. The e2e test converts a quiet clip and a loud clip with the box on, and checks the two end up within 1 LU of each other.

Done when two songs that sounded far apart in volume play at about the same volume with the box ticked, and nothing changes with it unticked.
