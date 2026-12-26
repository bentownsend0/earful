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
  // asetnsamples: loudnorm can pass the FLAC encoder blocks bigger than it takes, on short songs.
  return ['-hide_banner', '-nostdin', '-y', '-i', input, '-map', '0', '-map_metadata', '0', '-c', 'copy',
    '-af', `${LOUDNORM},asetnsamples=n=4096:p=0`, '-ar', '44100', ...ENCODERS[format], output];
}

// Link list: several Links pasted one per line, converted one after another.
const MAX_LINKS = 50;

/**
 * The Links in a Link list, in order, without blank lines or repeats: { links } or { error }. A line that isn't a
 * Link is named by its line number, and nothing starts.
 */
function readLinks(text) {
  const lines = String(text ?? '').split(/\r\n|\r|\n/);
  const links = new Set(); // a Set, so a huge paste is still refused quickly
  const bad = [];
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!t) return;
    let url = null;
    try { url = /^https?:\/\/\S+$/i.test(t) ? checkLink(t) : null; } catch { url = null; }
    if (!url) return bad.push(i + 1);
    links.add(url);
  });
  if (bad.length === 1) return { error: `Line ${bad[0]} isn\u2019t a link. Each line should be one link, starting with https://` };
  if (bad.length > 1) {
    const named = bad.length > 6 ? `${bad.slice(0, 5).join(', ')} and ${bad.length - 5} more` : `${bad.slice(0, -1).join(', ')} and ${bad.at(-1)}`;
    return { error: `Lines ${named} aren\u2019t links. Each line should be one link, starting with https://` };
  }
  if (links.size === 0) return { error: 'Paste some links first, one on each line.' };
  if (links.size > MAX_LINKS) return { error: `That\u2019s ${links.size} links. Riplay can take up to ${MAX_LINKS} at a time.` };
  return { links: [...links] };
}

// Trim: Start at and End at, under More options.
const TRIM_UNREADABLE = 'Riplay can\u2019t read that time. Type it like 0:45 or 1:02:30.';

/** Seconds from a time like "45", "0:45", "1:02:30" or "1:05.5"; null when empty; NaN when it can't be read. */
function parseTime(text) {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t) return null;
  const match = /^(\d{1,4})(?::(\d{1,2}))?(?::(\d{1,2}))?(?:[.,](\d{1,3}))?$/.exec(t);
  if (!match) return NaN;
  const parts = [match[1], match[2], match[3]].filter((p) => p !== undefined).map(Number);
  if (parts.slice(1).some((p) => p >= 60)) return NaN;
  const seconds = parts.reduce((sum, p) => sum * 60 + p, 0) + (match[4] ? Number(`0.${match[4]}`) : 0);
  return seconds;
}

/**
 * The trim from the two boxes: { trim: null } for none, { trim: { start, end } } (either may be null), or
 * { error, field } with a message to show by that box.
 */
function readTrim(startText, endText) {
  const start = parseTime(startText);
  const end = parseTime(endText);
  if (Number.isNaN(start)) return { error: TRIM_UNREADABLE, field: 'start' };
  if (Number.isNaN(end)) return { error: TRIM_UNREADABLE, field: 'end' };
  if (end !== null && end <= (start || 0)) return { error: 'End at has to be later than Start at.', field: 'end' };
  // entered: he typed a time, even one like 0:00 that cuts nothing, so he wants one song, not Album chapters.
  const entered = start !== null || end !== null;
  if (!start && end === null) return { trim: null, entered };
  return { trim: { start: start || null, end }, entered };
}

// A trim seeks this much early, then cuts the decoded sound exactly: MP3 seeking can leave the first moments silent.
const TRIM_LEAD = 0.25;
const seconds = (n) => String(Math.round(n * 1000) / 1000);

/** Seconds as the time he'd type: 0:45, 1:02:30. */
function clock(seconds) {
  const s = Math.floor(seconds);
  const two = (n) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** ffmpeg args that keep `input` from `start` to `end` seconds, re-encoded to `format`, with Cover art and tags. */
function trimArgs(input, output, format, { start, end }) {
  if (!FORMATS.includes(format)) throw new Error(`Unknown format: ${format}`);
  const seek = start > TRIM_LEAD ? start - TRIM_LEAD : 0;
  const cut = [start ? `start=${seconds(start - seek)}` : '', end != null ? `end=${seconds(end - seek)}` : ''].filter(Boolean).join(':');
  return ['-hide_banner', '-nostdin', '-y', ...(seek ? ['-ss', seconds(seek)] : []),
    // Only the sound and Cover art: an M4A chapter track would keep the old length.
    '-i', input, '-map', '0:a', '-map', '0:v?', '-map_metadata', '0', '-map_chapters', '-1',
    '-af', `atrim=${cut},asetpts=PTS-STARTPTS`, '-c', 'copy', ...ENCODERS[format], output];
}

// Album chapters: after a single video is converted, yt-dlp writes what Riplay needs to split it.
const INFO_TEMPLATE = 'after_move:%(.{duration,chapters,title,artist})j';
const SPLIT_MIN_CHAPTERS = 3;
const SPLIT_MIN_SECONDS = 600;

// Characters Windows and macOS don't allow in file names, swapped for look-alikes the way yt-dlp does.
const UNSAFE = { '/': '\u29f8', '\\': '\u29f9', ':': '\uff1a', '*': '\uff0a', '?': '\uff1f', '"': '\uff02', '<': '\uff1c', '>': '\uff1e', '|': '\uff5c' };
/** A file name stem that's safe on Windows and macOS, at most 150 bytes like yt-dlp's. */
function safeName(text) {
  let name = String(text).replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\/\\:*?"<>|]/g, (c) => UNSAFE[c]).replace(/\s+/g, ' ').trim();
  const chars = Array.from(name); // whole characters, so an emoji is never cut in half
  while (Buffer.byteLength(chars.join('')) > 150) chars.pop();
  name = chars.join('').replace(/[. ]+$/, '');
  // Windows keeps these names for devices, even with an extension after them.
  return name.replace(/^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(?=\.|$)/i, '$1_');
}

// A leading track number with punctuation: "01. ", "1 - ", "3) ", "Track 4: ". "99 Luftballons" is left alone.
const TRACK_NUMBER = /^\s*(?:track\s*)?\d{1,3}\s*[.):\-\u2013\u2014]\s+/i;
// "(Full Album)", "[Full Album - Royalty-Free Music]" and a trailing "- full album".
const FULL_ALBUM = /\s*[(\[][^)\]]*full\s+album[^)\]]*[)\]]|\s*[-|\u2013\u2014]?\s*full\s+album\s*$/gi;

/**
 * How to split a converted video into one song per Chapter, or null to keep it whole: only a video at least
 * 10 minutes long with at least 3 Chapters, in order, not overlapping, and inside the video. Songs are named
 * "NN Artist - Chapter", or "NN Chapter" when the Chapter title already names one, or "NN Album - Chapter" when
 * the artist isn't known.
 */
function chapterPlan(info) {
  const chapters = Array.isArray(info?.chapters) ? info.chapters : [];
  if (!(info?.duration >= SPLIT_MIN_SECONDS) || chapters.length < SPLIT_MIN_CHAPTERS) return null;
  const album = tidyTitle(String(info.title || '')).replace(FULL_ALBUM, '').replace(new RegExp(TRAILING), '').trim();
  const artist = typeof info.artist === 'string' && info.artist.trim() ? info.artist.trim() : null;
  const width = Math.max(2, String(chapters.length).length);
  const songs = [];
  let previous = 0;
  for (const [i, chapter] of chapters.entries()) {
    const start = Number(chapter.start_time);
    // A last Chapter that runs past the end stops at the end.
    const end = Math.min(Number(chapter.end_time), info.duration);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < previous - 0.5 || end - start < 1) return null;
    previous = end;
    const track = i + 1;
    let title = typeof chapter.title === 'string' ? chapter.title : '';
    if (/^<Untitled Chapter \d+>$/.test(title)) title = '';
    title = tidyTitle(title.replace(TRACK_NUMBER, '')).trim() || `Track ${track}`;
    // A Chapter title with " - " in it usually names the artist already ("Vividry - My World"), so it's left alone.
    const by = artist || album;
    const named = by && !/.+ - .+/.test(title) ? `${by} - ${title}` : title;
    const number = String(track).padStart(width, '0');
    songs.push({ start, end, track, name: safeName(`${number} ${named}`), tags: { title, track: `${track}/${chapters.length}`, album, ...(artist ? { artist } : {}) } });
  }
  return { album, songs };
}

/** ffmpeg args that copy the part of `input` from `start` to `end` seconds, with these tags, without re-encoding. */
function cutArgs(input, output, format, { start, end, tags = {} }) {
  if (!FORMATS.includes(format)) throw new Error(`Unknown format: ${format}`);
  // No NULs: Node refuses to start a program with one in its arguments.
  const metadata = Object.entries(tags).flatMap(([key, value]) => ['-metadata', `${key}=${String(value).replaceAll('\0', '')}`]);
  // Copied FLAC keeps the whole album's length in its header, so its audio is re-encoded, losslessly.
  const cut = Boolean(start) || end != null;
  const audio = format === 'flac' && cut ? ['-c:a', 'flac'] : [];
  return ['-hide_banner', '-nostdin', '-y', ...(start ? ['-ss', String(start)] : []), ...(end != null ? ['-to', String(end)] : []),
    '-i', input,
    // A cut drops the album's chapter marks. Changing only tags keeps them where they are (-copyts), and maps just the
    // sound and Cover art, as an M4A's chapter track is made again from the marks.
    ...(cut ? ['-map', '0', '-map_chapters', '-1'] : ['-map', '0:a', '-map', '0:v?', '-copyts']), '-map_metadata', '0', '-c', 'copy', ...audio, ...metadata,
    ...(format === 'mp3' ? ['-id3v2_version', '3'] : []), '-f', ENCODERS[format].at(-1), output];
}

/** ffmpeg args that play a song through, reporting how far it got, to check it holds sound. */
const checkArgs = (file) => ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-nostats', '-progress', 'pipe:1',
  '-i', file, '-map', '0:a:0', '-f', 'null', '-'];

/** How many seconds checkArgs' output says the song played for. */
function playedSeconds(progress) {
  const times = [...String(progress).matchAll(/^out_time_us=(\d+)$/gm)];
  return times.length ? Number(times.at(-1)[1]) / 1e6 : 0;
}

/** True if checkArgs' output says the song plays for most of `seconds`. */
function longEnough(progress, seconds) {
  const played = playedSeconds(progress);
  return played > 0 && played >= seconds * 0.9;
}

// Fix the name: what he types on the done screen, kept to one line of at most 200 characters.
const cleanTag = (value) => (typeof value === 'string' ? value : '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

/** The file name stem for a song he named: "Artist - Title", or "Title" with no artist. Empty if there's no title. */
function songName(artist, title) {
  const a = cleanTag(artist);
  const t = cleanTag(title);
  return t ? safeName(a ? `${a} - ${t}` : t) : '';
}

/**
 * The artist and title to fill in on the done screen: from what yt-dlp wrote about the video (INFO_TEMPLATE), or
 * from the saved file's name when that's missing. A title like "Artist - Song" is split, so saving it unchanged
 * keeps the same name.
 */
/** ffmpeg args that print a song's tags (in ffmetadata form, for tagsFrom). */
const tagArgs = (file) => ['-hide_banner', '-nostdin', '-v', 'error', '-i', file, '-f', 'ffmetadata', '-'];

/** The artist and title from ffmpeg's ffmetadata output: its first part, before any [STREAM] or [CHAPTER]. */
function tagsFrom(text) {
  const tags = {};
  const input = String(text);
  let key = null; // null while reading a key, then the key while reading its value
  let part = '';
  const end = () => {
    if (key && (key === 'artist' || key === 'title') && !(key in tags)) tags[key] = part;
    key = null;
    part = '';
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '\\' && i + 1 < input.length) part += input[++i]; // escaped =, ;, #, \ or a line break
    else if (c === '\n') end();
    else if (part === '' && key === null && (c === ';' || c === '#')) i = input.indexOf('\n', i) < 0 ? input.length : input.indexOf('\n', i) - 1; // a comment
    else if (part === '' && key === null && c === '[') break;
    else if (c === '=' && key === null) { key = part.toLowerCase(); part = ''; }
    else part += c;
  }
  end();
  return tags;
}

function songParts(info, fileName) {
  const stem = String(fileName || '').replace(/\.[^.]+$/, '');
  const known = typeof info?.title === 'string' && cleanTag(info.title);
  const title = known ? cleanTag(info.title) : cleanTag(stem);
  const artist = known && typeof info.artist === 'string' ? cleanTag(info.artist) : '';
  // "Queen - Bohemian Rhapsody" is split. With an artist, only when its first part is that artist or a word-for-word
  // start of it ("Queen" for "Queen Official"), so "Track - Live" by The Artist and "Live - Acoustic" by Livewire keep both.
  const split = /^(.+?) - (.+)$/.exec(title);
  if (!split) return { artist, title };
  const [a, b] = [split[1].toLowerCase(), artist.toLowerCase()];
  return !artist || a === b || b.startsWith(`${a} `) ? { artist: split[1], title: split[2] } : { artist, title };
}

function convertArgs({ url, format, playlist, count, workDir, tempDir, infoFile, ffmpeg, deno }) {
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
    ...(infoFile && !playlist ? ['--print-to-file', INFO_TEMPLATE, infoFile] : []),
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

module.exports = { MAX_LINKS, readLinks, FORMATS, BASE, tidyTitle, safeName, cleanTag, songName, songParts, chapterPlan, cutArgs, checkArgs, parseTime, readTrim, trimArgs, tagArgs, tagsFrom, playedSeconds, longEnough, clock, levelArgs, versionNewer, aclAllows, freeName, savedName, checkLink, probeArgs, readProbe, convertArgs, parseLine, friendlyError };
