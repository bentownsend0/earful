// Pure helpers for driving yt-dlp. No Electron here, so it's unit-testable.

const FORMATS = ['mp3', 'm4a', 'wav', 'flac'];

const PROGRESS = 'download:RIPLAY|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(info.playlist_index)s|%(info.n_entries)s';
const POSTPROCESS = 'postprocess:RIPLAY_PP|%(progress.status)s|%(info.playlist_index)s|%(info.n_entries)s';

/** Throws a user-facing message if the Link isn't a web address. */
function checkLink(text) {
  let url;
  try {
    url = new URL(String(text).trim());
  } catch {
    throw new Error("That doesn't look like a link. Copy the address of the video or song page and paste it here.");
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Riplay needs a web link that starts with https://');
  }
  return url.href;
}

// YouTube needs a JavaScript runtime to pass its challenges; we bundle Deno on Windows.
const runtimeArgs = (deno) => (deno ? ['--js-runtimes', `deno:${deno}`] : []);
// Ignore any yt-dlp config or plugins on the PC, and talk UTF-8 whatever the Windows code page.
const BASE = ['--ignore-config', '--no-plugin-dirs', '--encoding', 'utf-8'];

// Bracketed clutter in video titles: "(Official Video)", "[HD]", "(Lyrics)" and so on. Only after
// other text, so a title is never emptied. Written to work as both a JavaScript and a Python regex.
const CLUTTER = String.raw`(?<=\S)\s*[(\[](?:official\s*)?(?:(?:music|lyrics?|hd|hq|4k)\s*)?(?:video|audio|visuali[sz]er|lyrics?)(?:\s*video)?[)\]]|(?<=\S)\s*[(\[](?:hd|hq|4k|1080p|720p|official)[)\]]`;
// What's left at the end after removing clutter, like the " -" in "Song - (Official Video)".
const TRAILING = String.raw`\s+[-|\u2013\u2014]\s*$`;

/**
 * yt-dlp options that tidy the title tag, and set `named`, the name the file is saved under:
 * "Artist - Title" when the site gives an artist and the title doesn't already have " - " in it.
 */
const NAME_ARGS = [
  '--replace-in-metadata', 'title', `(?i)${CLUTTER}`, '',
  '--replace-in-metadata', 'title', TRAILING, '',
  '--parse-metadata', '%(artist&{} - |)s%(title)s:(?P<named>.+)',
  '--parse-metadata', 'title:(?P<named>.+ - .+)',
];

/** What NAME_ARGS does to a title, for tests. Python's re and JavaScript agree on these patterns. */
function tidyTitle(title, artist) {
  const tidy = title.replace(new RegExp(CLUTTER, 'gi'), '').replace(new RegExp(TRAILING), '');
  return artist && !/.+ - .+/.test(tidy) ? `${artist} - ${tidy}` : tidy;
}

// The video's thumbnail becomes the song's Cover art, cropped to the middle square.
// WAV can't hold a picture. A thumbnail that's already JPEG (SoundCloud's are square) isn't cropped.
const coverArgs = (format) => (format === 'wav' ? [] : [
  '--embed-thumbnail', '--convert-thumbnails', 'jpg',
  '--ppa', 'ThumbnailsConvertor+ffmpeg_o:-vf "crop=min(iw\\,ih):min(iw\\,ih)"',
]);

function probeArgs(url, deno) {
  return [...BASE, '--flat-playlist', '--dump-single-json', '--no-warnings', ...runtimeArgs(deno), '--', url];
}

const isCollection = (info) => info._type === 'playlist' || info._type === 'multi_video';

/** Reads `yt-dlp --dump-single-json` output. */
function readProbe(url, json) {
  const info = JSON.parse(json);
  const isPlaylist = isCollection(info);
  const count = isPlaylist ? (info.entries?.length || info.playlist_count || 0) : 1;
  // shortcut: nested collections that yt-dlp lists only as links can't be spotted here; --max-downloads still caps them.
  const nested = isPlaylist && (info.entries || []).some((entry) => entry && (isCollection(entry) || entry.entries));
  if ((isPlaylist && count === 0) || nested) throw new Error('Riplay can\u2019t tell how many songs are at that link. Try the link to one song instead.');
  return {
    title: info.title || null,
    isPlaylist,
    count,
    singleUrl: isPlaylist ? singleSong(url) : null,
  };
}

// shortcut: only YouTube Links name one song inside a playlist; other sites get "Convert all" only.
function singleSong(link) {
  const url = new URL(link);
  const short = url.hostname === 'youtu.be';
  const id = short ? url.pathname.slice(1) : url.searchParams.get('v');
  const youtube = short || /(^|\.)(youtube\.com|youtube-nocookie\.com)$/.test(url.hostname);
  return youtube && /^[\w-]{11}$/.test(id || '') ? `https://www.youtube.com/watch?v=${id}` : null;
}

// Even volume: after yt-dlp finishes, Riplay runs ffmpeg's single-pass loudnorm on each song, to
// -14 LUFS with peaks under -1 dB. Not inside yt-dlp, because yt-dlp skips its own conversion when
// the site's stream is already in the chosen Format. 44.1 kHz, because loudnorm otherwise outputs
// 192 kHz. Cover art and tags are copied across.
const LOUDNORM = 'loudnorm=I=-14:TP=-1:LRA=11';
const ENCODERS = {
  mp3: ['-c:a', 'libmp3lame', '-q:a', '0', '-id3v2_version', '3', '-f', 'mp3'],
  m4a: ['-c:a', 'aac', '-b:a', '256k', '-f', 'mp4'],
  wav: ['-c:a', 'pcm_s16le', '-f', 'wav'],
  flac: ['-c:a', 'flac', '-f', 'flac'],
};
function levelArgs(input, output, format) {
  if (!FORMATS.includes(format)) throw new Error(`Unknown format: ${format}`);
  return ['-hide_banner', '-nostdin', '-y', '-i', input, '-map', '0', '-map_metadata', '0', '-c', 'copy',
    '-af', LOUDNORM, '-ar', '44100', ...ENCODERS[format], output];
}

function convertArgs({ url, format, playlist, count, workDir, tempDir, ffmpeg, deno }) {
  if (!FORMATS.includes(format)) throw new Error(`Unknown format: ${format}`);
  return [
    ...BASE,
    '--extract-audio', '--audio-format', format, '--audio-quality', '0',
    '--embed-metadata', ...NAME_ARGS, ...coverArgs(format),
    '--no-mtime', // file date = today, so new files sort to the top in Explorer
    // Each Conversion gets its own empty folder; main moves the results into the Riplay folder.
    '--paths', `home:${workDir}`, '--paths', `temp:${tempDir}`,
    // The number keeps same-titled songs apart and in playlist order; main strips it (see savedName).
    '--output', '%(autonumber)05d %(named).150B.%(ext)s',
    playlist ? '--yes-playlist' : '--no-playlist',
    // Never download more songs than he agreed to, even if a collection has nested ones.
    '--max-downloads', String(playlist ? count : 1),
    // Only ever try the songs he agreed to, even if one fails or the playlist grows.
    ...(playlist ? ['--playlist-items', `1:${count}`] : []),
    ...(ffmpeg ? ['--ffmpeg-location', ffmpeg] : []),
    ...runtimeArgs(deno),
    '--newline', '--progress', '--progress-template', PROGRESS, '--progress-template', POSTPROCESS,
    '--', url,
  ];
}

const num = (s) => (s && s !== 'NA' && s !== 'None' ? Number(s) : null);

/** Turns one line of yt-dlp output into an event, or null if it's noise. */
function parseLine(line) {
  if (line.startsWith('RIPLAY_PP|')) {
    const [, status, index, count] = line.trim().split('|');
    return { type: 'converting', done: status === 'finished', index: num(index), count: num(count) };
  }
  if (line.startsWith('RIPLAY|')) {
    const [, done, total, estimate, index, count] = line.trim().split('|');
    const size = num(total) ?? num(estimate);
    const fraction = size ? Math.min(1, num(done) / size) : null;
    return { type: 'downloading', fraction, index: num(index), count: num(count) };
  }
  return null;
}

/** "Song.mp3" -> "Song (2).mp3" when the name is taken, so a Conversion never replaces an earlier file. */
function freeName(name, exists) {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let candidate = name;
  for (let n = 2; exists(candidate); n++) candidate = `${stem} (${n})${ext}`;
  return candidate;
}

const ERRORS = [
  [/not a bot/i, 'YouTube wants to check this isn\u2019t a robot. Wait an hour or so, then try again.'],
  [/private video|members-only|confirm your age|age-restricted|login required|requires authentication/i,
    'That video is private or needs a sign-in, so Riplay can\u2019t get it.'],
  [/video unavailable|has been removed|not available in your country|no longer available|HTTP Error 404/i,
    'That video isn\u2019t available any more, or isn\u2019t available in this country.'],
  [/unsupported url|not a valid url|no video formats|no media found|unable to extract/i,
    'Riplay can\u2019t find any sound at that link. Check it\u2019s the address of a video or song page.'],
  [/getaddrinfo|network is unreachable|timed out|unable to download webpage|connection (refused|reset)|ssl/i,
    'Riplay couldn\u2019t reach the website. Check the internet is working, then try again.'],
  [/no space left/i, 'The computer\u2019s disk is full. Delete some files, then try again.'],
];

function friendlyError(stderr) {
  for (const [pattern, message] of ERRORS) if (pattern.test(stderr)) return message;
  return 'Something went wrong getting that sound. Try again, or try a different link.';
}

const savedName = (name) => name.replace(/^\d{5,} /, '');

// yt-dlp versions look like 2026.12.12 or 2026.12.12.1. True if a is newer than b.
function versionNewer(a, b) {
  const pa = String(a).trim().split('.').map(Number);
  const pb = String(b).trim().split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

// True if `ls -le` output has an ACL entry that grants anything. Deny entries (macOS puts
// "group:everyone deny delete" on home folders) are fine.
const aclAllows = (listing) => /^\s*\d+: .*\sallow\s/m.test(listing);

module.exports = { FORMATS, BASE, tidyTitle, levelArgs, versionNewer, aclAllows, freeName, savedName, checkLink, probeArgs, readProbe, convertArgs, parseLine, friendlyError };
