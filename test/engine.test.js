const test = require('node:test');
const assert = require('node:assert/strict');
const e = require('../src/engine');

test('checkLink accepts web links and rejects everything else', () => {
  assert.equal(e.checkLink('  https://youtu.be/abc  '), 'https://youtu.be/abc');
  assert.throws(() => e.checkLink('hello'), /doesn't look like a link/);
  assert.throws(() => e.checkLink('file:///C:/secret'), /https/);
  assert.throws(() => e.checkLink('--exec calc'), /doesn't look like a link/);
});

test('convertArgs puts the Link after -- and picks the Format', () => {
  const args = e.convertArgs({ url: 'https://x.test/v', format: 'flac', playlist: false, workDir: 'O', tempDir: 'T', ffmpeg: 'F' });
  assert.deepEqual(args.slice(-2), ['--', 'https://x.test/v']);
  assert.equal(args[args.indexOf('--audio-format') + 1], 'flac');
  assert.ok(args.includes('--no-playlist'));
  assert.ok(!args.includes('--ignore-errors'));
  assert.equal(args[args.indexOf('--ffmpeg-location') + 1], 'F');
  assert.ok(!args.includes('--js-runtimes'));
  assert.deepEqual(e.probeArgs('u', 'D').slice(-4), ['--js-runtimes', 'deno:D', '--', 'u']);
  assert.throws(() => e.convertArgs({ url: 'u', format: 'exe' }), /Unknown format/);
});

test('convertArgs caps a Playlist at the agreed count and ignores PC config', () => {
  const args = e.convertArgs({ url: 'u', format: 'mp3', playlist: true, count: 7, workDir: 'O', tempDir: 'T' });
  assert.ok(args.includes('--yes-playlist'));
  assert.equal(args[args.indexOf('--max-downloads') + 1], '7');
  assert.equal(args[args.indexOf('--playlist-items') + 1], '1:7');
  assert.ok(!args.includes('--ignore-errors') && !args.includes('--ffmpeg-location'));
  assert.deepEqual(args.slice(0, 4), e.BASE);
  assert.equal(e.convertArgs({ url: 'u', format: 'mp3', playlist: false, workDir: 'W', tempDir: 'T' })[e.convertArgs({ url: 'u', format: 'mp3', playlist: false, workDir: 'W', tempDir: 'T' }).indexOf('--max-downloads') + 1], '1');
});

test('parseLine reads progress, conversion and file lines', () => {
  assert.deepEqual(e.parseLine('RIPLAY|50|200|NA|NA|NA'), { type: 'downloading', fraction: 0.25, index: null, count: null });
  assert.deepEqual(e.parseLine('RIPLAY|50|NA|100|3|12'), { type: 'downloading', fraction: 0.5, index: 3, count: 12 });
  assert.equal(e.parseLine('RIPLAY|50|NA|NA|NA|NA').fraction, null);
  assert.deepEqual(e.parseLine('RIPLAY_PP|finished|NA|NA'), { type: 'converting', done: true, index: null, count: null });
  assert.equal(e.parseLine('[youtube] abc: Downloading webpage'), null);
});

test('readProbe spots Playlists', () => {
  const single = e.readProbe('https://youtu.be/a', JSON.stringify({ _type: 'video', title: 'Song' }));
  assert.deepEqual(single, { title: 'Song', isPlaylist: false, count: 1, singleUrl: null });
  const list = e.readProbe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=b', JSON.stringify({ _type: 'playlist', title: 'Mix', entries: [{}, {}, {}] }));
  assert.deepEqual(list, { title: 'Mix', isPlaylist: true, count: 3, singleUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
  // A v= parameter on another site doesn't prove the Link names one song.
  assert.equal(e.readProbe('https://x.test/p?v=dQw4w9WgXcQ', JSON.stringify({ _type: 'playlist', entries: [{}, {}] })).singleUrl, null);
  assert.throws(() => e.readProbe('https://x.test/p', JSON.stringify({ _type: 'playlist', entries: [{ _type: 'playlist' }, {}] })), /how many songs/);
  const parts = e.readProbe('https://x.test/v', JSON.stringify({ _type: 'multi_video', entries: [{}, {}] }));
  assert.equal(parts.isPlaylist, true);
  assert.equal(parts.count, 2);
  assert.throws(() => e.readProbe('https://x.test/p', JSON.stringify({ _type: 'playlist', entries: [] })), /how many songs/);
});

test('savedName strips only the ordering number', () => {
  assert.equal(e.savedName('00002 Intro.mp3'), 'Intro.mp3');
  assert.equal(e.savedName('00003 12345 Main Street.mp3'), '12345 Main Street.mp3');
});

test('short YouTube links still offer just this song', () => {
  const probe = JSON.stringify({ _type: 'playlist', entries: [{}, {}] });
  assert.equal(e.readProbe('https://youtu.be/dQw4w9WgXcQ?list=x', probe).singleUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(e.readProbe('https://youtu.be/bad?list=x', probe).singleUrl, null);
});

test('freeName never reuses a taken name', () => {
  const taken = new Set(['Intro.mp3', 'Intro (2).mp3']);
  assert.equal(e.freeName('Intro.mp3', (n) => taken.has(n)), 'Intro (3).mp3');
  assert.equal(e.freeName('Outro.mp3', (n) => taken.has(n)), 'Outro.mp3');
});

test('friendlyError explains common failures in plain words', () => {
  assert.match(e.friendlyError('ERROR: [youtube] x: Private video'), /private/);
  assert.match(e.friendlyError("ERROR: Sign in to confirm you're not a bot"), /robot/);
  assert.match(e.friendlyError('ERROR: Unsupported URL: https://example.com'), /can\u2019t find any sound/);
  assert.match(e.friendlyError('urlopen error [Errno 11001] getaddrinfo failed'), /internet/);
  assert.match(e.friendlyError('weird'), /Something went wrong/);
});

test('versionNewer compares yt-dlp versions', () => {
  const { versionNewer } = require('../src/engine');
  assert.equal(versionNewer('2026.12.13', '2026.12.12'), true);
  assert.equal(versionNewer('2026.12.12.1', '2026.12.12'), true);
  assert.equal(versionNewer('2026.12.12', '2026.12.12\n'), false);
  assert.equal(versionNewer('2026.11.30', '2026.12.01'), false);
});

test('aclAllows only flags ACL entries that grant access', () => {
  const home = 'drwxr-x---+ 111 ben  staff  3552 Dec 25 00:40 /Users/ben\n 0: group:everyone deny delete\n';
  assert.equal(e.aclAllows(home), false);
  assert.equal(e.aclAllows('drwx------  4 ben  staff  128 Dec 25 00:34 /x/engine\n'), false);
  assert.equal(e.aclAllows(home + ' 1: user:eve allow add_file,delete_child\n'), true);
});

test('tidyTitle removes clutter and keeps what tells songs apart', () => {
  const cases = [
    ['Artist - Song (Official Video) [HD]', null, 'Artist - Song'],
    ['Artist - Song (Official Music Video)', null, 'Artist - Song'],
    ['Song (official audio)', null, 'Song'],
    ['Song [Lyrics]', null, 'Song'],
    ['Song (Lyric Video)', null, 'Song'],
    ['Song (Official Lyric Video)', null, 'Song'],
    ['Song (Visualiser)', null, 'Song'],
    ['Song (HQ)', null, 'Song'],
    ['Song [4K]', null, 'Song'],
    ['Song - (Official Video)', null, 'Song'],
    ['Artist - Song (Live)', null, 'Artist - Song (Live)'],
    ['Song (Remastered 2011)', null, 'Song (Remastered 2011)'],
    ['Song (feat. Someone)', null, 'Song (feat. Someone)'],
    ['Song (Acoustic)', null, 'Song (Acoustic)'],
    ['Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)', null, 'Rick Astley - Never Gonna Give You Up (4K Remaster)'],
    ['(Official Video)', null, '(Official Video)'],
    ['Video Killed the Radio Star', null, 'Video Killed the Radio Star'],
    ['Flickermood', 'Forss', 'Forss - Flickermood'],
    ['Forss - Flickermood', 'Forss', 'Forss - Flickermood'],
    ['Song (Official Video)', 'Artist', 'Artist - Song'],
  ];
  for (const [title, artist, want] of cases) assert.equal(e.tidyTitle(title, artist), want, title);
});

test('convertArgs adds Cover art except for WAV, and names files from the tidied title', () => {
  const args = (format) => e.convertArgs({ url: 'u', format, playlist: false, workDir: 'W', tempDir: 'T' });
  for (const format of ['mp3', 'm4a', 'flac']) {
    assert.ok(args(format).includes('--embed-thumbnail'), format);
    assert.equal(args(format)[args(format).indexOf('--convert-thumbnails') + 1], 'jpg');
  }
  assert.ok(!args('wav').includes('--embed-thumbnail') && !args('wav').includes('--convert-thumbnails'));
  const mp3 = args('mp3');
  assert.match(mp3[mp3.indexOf('--output') + 1], /%\(named\)\.150B/);
  assert.ok(mp3.indexOf('--replace-in-metadata') < mp3.indexOf('--parse-metadata'));
});

test('levelArgs keeps Cover art and tags, and names an encoder so copied streams get levelled', () => {
  const args = e.levelArgs('in.m4a', 'in.m4a.part', 'm4a');
  assert.deepEqual(args.slice(-1), ['in.m4a.part']);
  assert.equal(args[args.indexOf('-i') + 1], 'in.m4a');
  assert.ok(args.includes('-map_metadata') && args.join(' ').includes('-map 0 '));
  assert.match(args[args.indexOf('-af') + 1], /^loudnorm=I=-14/);
  assert.equal(args[args.indexOf('-ar') + 1], '44100');
  assert.equal(args[args.lastIndexOf('-c:a') + 1], 'aac');
  assert.equal(args[args.indexOf('-f') + 1], 'mp4');
  for (const format of e.FORMATS) assert.ok(e.levelArgs('a', 'b', format).includes('-c:a'), format);
  assert.throws(() => e.levelArgs('a', 'b', 'exe'), /Unknown format/);
});

// Needs the Engine (npm run fetch-engine), so CI's unit-test step skips it; the e2e tests run it too.
const ffmpeg = require('node:path').join(__dirname, '..', 'engine', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
test('levelling brings a quiet song and a loud song to within 1 LU', { skip: !require('node:fs').existsSync(ffmpeg) && 'no Engine' }, () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync, spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-level-'));
  const measure = (file) => {
    const r = spawnSync(ffmpeg, ['-nostats', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' });
    return Number([...r.stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop()[1]);
  };
  try {
    const levels = [];
    for (const [name, volume] of [['quiet', 0.02], ['loud', 0.9]]) {
      const file = path.join(dir, `${name}.mp3`);
      execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=8,volume=${volume}`, '-c:a', 'libmp3lame', file]);
      execFileSync(ffmpeg, ['-v', 'error', ...e.levelArgs(file, `${file}.part`, 'mp3')]);
      levels.push([measure(file), measure(`${file}.part`)]);
    }
    const [[quietBefore, quiet], [loudBefore, loud]] = levels;
    assert.ok(loudBefore - quietBefore > 20, `test clips should start far apart: ${quietBefore} vs ${loudBefore}`);
    assert.ok(Math.abs(quiet - loud) <= 1, `${quiet} vs ${loud}`);
    assert.ok(Math.abs(quiet + 14) <= 1, `${quiet}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
