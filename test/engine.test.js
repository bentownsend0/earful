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

// ---- Album chapters ----

const album = (chapters, extra = {}) => ({ duration: 1800, title: 'Vividry - Your Good Lies (Full Album)', chapters, ...extra });
const ch = (titles) => titles.map((title, i) => ({ start_time: i * 200, end_time: (i + 1) * 200, title }));

test('chapterPlan splits only a long video with at least 3 Chapters', () => {
  assert.equal(e.chapterPlan(null), null);
  assert.equal(e.chapterPlan({ duration: 1800, title: 'x' }), null);
  assert.equal(e.chapterPlan(album(ch(['a', 'b']))), null);
  assert.equal(e.chapterPlan(album(ch(['Intro', 'Verse', 'Chorus']), { duration: 240 })), null);
  assert.equal(e.chapterPlan(album(ch(['a', 'b', 'c']))).songs.length, 3);
  assert.equal(e.chapterPlan(album([...ch(['a', 'b']), { start_time: 400, end_time: 400, title: 'c' }])), null, 'an empty Chapter keeps it whole');
  const [a, b, c] = ch(['a', 'b', 'c']);
  assert.equal(e.chapterPlan(album([b, a, c])), null, 'Chapters out of order keep it whole');
  assert.equal(e.chapterPlan(album([a, { ...b, start_time: 100 }, c])), null, 'overlapping Chapters keep it whole');
  assert.equal(e.chapterPlan(album([a, b, { start_time: 1900, end_time: 2000, title: 'c' }], { duration: 1800 })), null, 'a Chapter after the end keeps it whole');
  assert.equal(e.chapterPlan(album([a, b, { ...c, end_time: 9999 }], { duration: 1800 })).songs[2].end, 1800, 'the last Chapter stops at the end');
});

test('chapterPlan names songs in order, with the artist, and tags them', () => {
  const plan = e.chapterPlan(album(ch(['01. My World', 'Vividry - Pass Me', '<Untitled Chapter 3>', '99 Luftballons', 'Track 5: Fire (Official Audio)']), { artist: 'Vividry' }));
  assert.equal(plan.album, 'Vividry - Your Good Lies');
  assert.deepEqual(plan.songs.map((s) => s.name), ['01 Vividry - My World', '02 Vividry - Pass Me', '03 Vividry - Track 3', '04 Vividry - 99 Luftballons', '05 Vividry - Fire']);
  assert.deepEqual(plan.songs[0].tags, { title: 'My World', track: '1/5', album: 'Vividry - Your Good Lies', artist: 'Vividry' });
  assert.deepEqual([plan.songs[1].start, plan.songs[1].end], [200, 400]);
  const noArtist = e.chapterPlan(album(ch(['weevil', 'moth', 'scarab']), { title: 'music for bugs - full album' }));
  assert.equal(noArtist.album, 'music for bugs');
  assert.equal(noArtist.songs[2].name, '03 music for bugs - scarab', 'no artist: the album names it');
  // A Chapter title with " - " is taken to name the artist already, as full-album videos usually do.
  assert.equal(e.chapterPlan(album(ch(['Vividry - My World', 'b', 'c']), { title: 'Your Good Lies' })).songs[0].name, '01 Vividry - My World');
  assert.equal(noArtist.songs[2].tags.artist, undefined);
});

test('safeName swaps characters files can’t have and caps the length', () => {
  assert.equal(e.safeName('AC/DC: Back?  in "Black". '), 'AC\u29f8DC\uff1a Back\uff1f in \uff02Black\uff02');
  assert.ok(Buffer.byteLength(e.safeName('é'.repeat(200))) <= 150);
  assert.ok(!e.safeName('a' + '😀'.repeat(60)).includes('\ufffd'), 'an emoji is never cut in half');
  assert.equal(e.safeName('a' + '😀'.repeat(60)), 'a' + '😀'.repeat(37));
});

test('cutArgs copies one Chapter with its tags and no chapter marks', () => {
  const args = e.cutArgs('in.mp3', 'out.mp3', 'mp3', { start: 200, end: 400, tags: { title: 'Pass Me', track: '2/5' } });
  assert.deepEqual(args.slice(args.indexOf('-ss'), args.indexOf('-i') + 2), ['-ss', '200', '-to', '400', '-i', 'in.mp3']);
  assert.equal(args[args.indexOf('-c') + 1], 'copy');
  assert.ok(args.join(' ').includes('-map_chapters -1'));
  assert.ok(args.includes('title=Pass Me') && args.includes('track=2/5'));
  assert.equal(args.at(-1), 'out.mp3');
  assert.equal(e.cutArgs('a', 'b', 'm4a', { start: 0, end: 1 })[e.cutArgs('a', 'b', 'm4a', { start: 0, end: 1 }).indexOf('-f') + 1], 'mp4');
  assert.throws(() => e.cutArgs('a', 'b', 'exe', {}), /Unknown format/);
  assert.ok(e.cutArgs('a', 'b', 'mp3', { tags: { title: 'x\0y' } }).includes('title=xy'), 'no NULs');
  const flac = e.cutArgs('a', 'b', 'flac', { start: 1, end: 2 });
  assert.deepEqual(flac.slice(flac.indexOf('-c'), flac.indexOf('-c') + 4), ['-c', 'copy', '-c:a', 'flac'], 'a FLAC cut is re-encoded losslessly');
});

test('longEnough reads how far ffmpeg played a song', () => {
  const progress = 'out_time_us=1000000\nprogress=continue\nout_time_us=185500000\nprogress=end\n';
  assert.equal(e.longEnough(progress, 188), true);
  assert.equal(e.longEnough(progress, 240), false);
  assert.equal(e.longEnough('', 1), false);
  assert.equal(e.longEnough('out_time_us=0\n', 0), false);
  assert.equal(e.playedSeconds('out_time_us=1000000\nout_time_us=2500000\n'), 2.5);
  assert.equal(e.playedSeconds(''), 0);
  assert.deepEqual(e.checkArgs('f.mp3').slice(-7), ['-i', 'f.mp3', '-map', '0:a:0', '-f', 'null', '-']);
});

test('convertArgs asks for the Chapters of a single video only', () => {
  const one = e.convertArgs({ url: 'u', format: 'mp3', playlist: false, workDir: 'W', tempDir: 'T', infoFile: 'I' });
  assert.equal(one[one.indexOf('--print-to-file') + 2], 'I');
  assert.ok(!e.convertArgs({ url: 'u', format: 'mp3', playlist: true, count: 2, workDir: 'W', tempDir: 'T', infoFile: 'I' }).includes('--print-to-file'));
});

test('songName builds "Artist - Title", or just the title, and is safe for a file name', () => {
  assert.equal(e.songName('Queen', 'Bohemian Rhapsody'), 'Queen - Bohemian Rhapsody');
  assert.equal(e.songName('', 'Bohemian Rhapsody'), 'Bohemian Rhapsody');
  assert.equal(e.songName('  AC/DC ', ' Back\nIn Black? '), 'AC\u29f8DC - Back In Black\uff1f');
  assert.equal(e.songName('Queen', '   '), '');
  assert.equal(e.songName(undefined, null), '');
  assert.equal(e.songName('', '..'), '');
  assert.ok(Buffer.byteLength(e.songName('é'.repeat(300), 'x')) <= 150);
});

test('cleanTag keeps one line of at most 200 characters', () => {
  assert.equal(e.cleanTag(' a\tb\r\nc  '), 'a b c');
  assert.equal(e.cleanTag(42), '');
  assert.equal(e.cleanTag({}), '');
  assert.equal(e.cleanTag('x'.repeat(300)).length, 200);
});

test('songParts fills in the artist and title Riplay saved', () => {
  assert.deepEqual(e.songParts({ title: 'Bohemian Rhapsody', artist: 'Queen' }, 'Queen - Bohemian Rhapsody.mp3'), { artist: 'Queen', title: 'Bohemian Rhapsody' });
  assert.deepEqual(e.songParts({ title: 'Some talk' }, 'Some talk.mp3'), { artist: '', title: 'Some talk' });
  // The title already names the artist, so saving it unchanged keeps the name.
  assert.deepEqual(e.songParts({ title: 'Queen - Bohemian Rhapsody', artist: 'Queen Official' }, 'Queen - Bohemian Rhapsody.mp3'), { artist: 'Queen', title: 'Bohemian Rhapsody' });
  // No info: go by the file name.
  assert.deepEqual(e.songParts({ title: 'Live - Acoustic', artist: 'Livewire' }, 'x.mp3'), { artist: 'Livewire', title: 'Live - Acoustic' });
  assert.deepEqual(e.songParts({ title: 'Track - Live', artist: 'The Artist' }, 'Track - Live.mp3'), { artist: 'The Artist', title: 'Track - Live' });
  // A longer name before the dash is part of the title, not a fuller artist.
  assert.deepEqual(e.songParts({ title: 'The Band - Song', artist: 'The' }, 'x.mp3'), { artist: 'The', title: 'The Band - Song' });
  assert.deepEqual(e.songParts(null, 'Queen - Bohemian Rhapsody.m4a'), { artist: 'Queen', title: 'Bohemian Rhapsody' });
  assert.deepEqual(e.songParts({ title: 5 }, 'Song.flac'), { artist: '', title: 'Song' });
});

test('cutArgs with only tags rewrites the artist and title without re-encoding, keeping chapter marks', () => {
  const args = e.cutArgs('in.m4a', 'out.m4a', 'm4a', { tags: { artist: '', title: '-y' } });
  assert.deepEqual(args, ['-hide_banner', '-nostdin', '-y', '-i', 'in.m4a', '-map', '0:a', '-map', '0:v?', '-copyts', '-map_metadata', '0',
    '-c', 'copy', '-metadata', 'artist=', '-metadata', 'title=-y', '-f', 'mp4', 'out.m4a']);
});

test('songName steers clear of names Windows keeps for devices', () => {
  assert.equal(e.songName('', 'CON'), 'CON_');
  assert.equal(e.songName('', 'lpt1.live'), 'lpt1_.live');
  assert.equal(e.songName('', 'Nul'), 'Nul_');
  assert.equal(e.songName('', 'Console'), 'Console');
  assert.equal(e.songName('Con', 'Air'), 'Con - Air');
});

test('tagsFrom reads the artist and title that ffmpeg prints, escapes and all', () => {
  const text = ';FFMETADATA1\ntitle=Two\\\nlines\nARTIST=A\\=b\\;c\\#d\\\\e\nencoder=Lavf\n[CHAPTER]\ntitle=Chapter one\n';
  assert.deepEqual(e.tagsFrom(text), { title: 'Two\nlines', artist: 'A=b;c#d\\e' });
  assert.deepEqual(e.tagsFrom(';FFMETADATA1\n# title=no\nencoder=x\n'), {});
  assert.deepEqual(e.tagArgs('a.mp3').slice(-5), ['-i', 'a.mp3', '-f', 'ffmetadata', '-']);
});

test('parseTime reads seconds, minutes and hours', () => {
  assert.equal(e.parseTime(''), null);
  assert.equal(e.parseTime('   '), null);
  assert.equal(e.parseTime(' 45 '), 45);
  assert.equal(e.parseTime('0:45'), 45);
  assert.equal(e.parseTime('1:02:30'), 3750);
  assert.equal(e.parseTime('1:05.5'), 65.5);
  assert.equal(e.parseTime('2,25'), 2.25);
  for (const bad of ['1:60', '1:00:60', 'abc', '12345', '1:2:3:4', '-5', '1:', ':30', '0:45 sec']) assert.ok(Number.isNaN(e.parseTime(bad)), bad);
  assert.equal(e.parseTime(45), null, 'strings only');
});

test('readTrim checks the two boxes together', () => {
  assert.deepEqual(e.readTrim('', ''), { trim: null, entered: false });
  assert.deepEqual(e.readTrim('0', ''), { trim: null, entered: true });
  assert.deepEqual(e.readTrim('0:10', ''), { trim: { start: 10, end: null }, entered: true });
  assert.deepEqual(e.readTrim('', '3:00'), { trim: { start: null, end: 180 }, entered: true });
  assert.deepEqual(e.readTrim('0:10', '0:40'), { trim: { start: 10, end: 40 }, entered: true });
  assert.deepEqual(e.readTrim('oops', ''), { error: 'Riplay can\u2019t read that time. Type it like 0:45 or 1:02:30.', field: 'start' });
  assert.equal(e.readTrim('', 'oops').field, 'end');
  assert.deepEqual(e.readTrim('1:00', '0:30'), { error: 'End at has to be later than Start at.', field: 'end' });
  assert.equal(e.readTrim('1:00', '1:00').field, 'end');
  assert.equal(e.readTrim('', '0').field, 'end');
});

test('trimArgs seeks a little early and cuts the decoded sound exactly, keeping Cover art and tags but not chapter marks', () => {
  assert.deepEqual(e.trimArgs('in.mp3', 'out.part', 'mp3', { start: 10, end: 40 }), ['-hide_banner', '-nostdin', '-y', '-ss', '9.75',
    '-i', 'in.mp3', '-map', '0:a', '-map', '0:v?', '-map_metadata', '0', '-map_chapters', '-1',
    '-af', 'atrim=start=0.25:end=30.25,asetpts=PTS-STARTPTS', '-c', 'copy',
    '-c:a', 'libmp3lame', '-q:a', '0', '-id3v2_version', '3', '-f', 'mp3', 'out.part']);
  const endOnly = e.trimArgs('in.m4a', 'out.part', 'm4a', { start: null, end: 90 });
  assert.ok(!endOnly.includes('-ss'));
  assert.ok(endOnly.includes('atrim=end=90,asetpts=PTS-STARTPTS'));
  // A start near the beginning isn't seeked to at all, and the times stay tidy.
  assert.ok(e.trimArgs('in.flac', 'o', 'flac', { start: 0.1, end: null }).includes('atrim=start=0.1,asetpts=PTS-STARTPTS'));
  assert.ok(e.trimArgs('in.flac', 'o', 'flac', { start: 45.3, end: 50.1 }).includes('atrim=start=0.25:end=5.05,asetpts=PTS-STARTPTS'));
  assert.throws(() => e.trimArgs('a', 'b', 'exe', { start: 1 }), /Unknown format/);
});

test('clock writes seconds the way they are typed', () => {
  assert.equal(e.clock(45.9), '0:45');
  assert.equal(e.clock(192), '3:12');
  assert.equal(e.clock(3750), '1:02:30');
});

test('readLinks keeps the Links in order, without blank lines or repeats', () => {
  assert.deepEqual(e.readLinks('https://a.com/1\n\n  https://a.com/1  \r\nhttps://b.com/2\n'), { links: ['https://a.com/1', 'https://b.com/2'] });
  assert.deepEqual(e.readLinks('https://a.com/1\rhttps://b.com/2'), { links: ['https://a.com/1', 'https://b.com/2'] });
});

test('readLinks names the lines that aren\u2019t Links', () => {
  assert.equal(e.readLinks('https://a.com\nhello').error, 'Line 2 isn\u2019t a link. Each line should be one link, starting with https://');
  assert.equal(e.readLinks('x\nhttps://a.com\n\nftp://b.com').error, 'Lines 1 and 4 aren\u2019t links. Each line should be one link, starting with https://');
  assert.equal(e.readLinks('a\nb\nc').error, 'Lines 1, 2 and 3 aren\u2019t links. Each line should be one link, starting with https://');
  assert.match(e.readLinks('1\n2\n3\n4\n5\n6\n7').error, /^Lines 1, 2, 3, 4, 5 and 2 more aren’t links\./);
  assert.equal(e.readLinks('https://a.com/two words').error.startsWith('Line 1 '), true);
});

test('readLinks takes at most 50 Links, and needs at least one', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => `https://a.com/${i}`).join('\n');
  assert.equal(e.readLinks(many(50)).links.length, 50);
  assert.equal(e.readLinks(`${many(50)}\nhttps://a.com/0`).links.length, 50); // a repeat doesn't count
  assert.equal(e.readLinks(many(51)).error, 'That\u2019s 51 links. Riplay can take up to 50 at a time.');
  assert.equal(e.readLinks(' \n\n').error, 'Paste some links first, one on each line.');
  assert.equal(e.readLinks(undefined).error, 'Paste some links first, one on each line.');
});
