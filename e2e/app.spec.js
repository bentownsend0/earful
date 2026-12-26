// Drives the real app. Set RIPLAY_EXE to test an installed build; otherwise runs from source.
const { test, expect, _electron } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const shots = path.join(__dirname, '..', 'test-results', 'screens');
const SOUNDCLOUD = 'https://soundcloud.com/forss/flickermood';
const SOUNDCLOUD_SET = 'https://soundcloud.com/forss/sets/soulhack';
const YOUTUBE = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'; // "Me at the zoo", 19 seconds
const ALBUM = 'https://www.youtube.com/watch?v=a56ijJDWy8k'; // a royalty-free full album, 30 minutes, 9 Chapters

let app, page, outDir;
// Its own user data for the whole run, inside the home folder because the Mac build only trusts user data there.
const userData = fs.mkdtempSync(path.join(os.homedir(), '.riplay-e2e-'));
test.afterAll(() => fs.rmSync(userData, { recursive: true, force: true }));
const launchEnv = () => ({ ...process.env, RIPLAY_OUT_DIR: outDir, RIPLAY_NO_UPDATE: '1', RIPLAY_USER_DATA: userData });
const launch = () => (process.env.RIPLAY_EXE
  ? _electron.launch({ executablePath: process.env.RIPLAY_EXE, env: launchEnv() })
  : _electron.launch({ args: ['.'], env: launchEnv() }));

test.beforeEach(async () => {
  // Inside user data, so it's in the home folder too: the Mac build only plays Recent songs from a folder nobody else can change.
  // Reached through a link, so the tests can tell a song's path from its real path.
  const real = fs.mkdtempSync(path.join(userData, 'out-'));
  outDir = `${real}-link`;
  fs.symlinkSync(real, outDir, 'junction');
  app = await launch();
  app.process().stderr.on('data', (d) => process.env.DEBUG_APP && process.stderr.write(d));
  page = await app.firstWindow();
  await page.setViewportSize({ width: 640, height: 720 }).catch(() => {});
  await app.evaluate(({ clipboard }) => clipboard.writeText(''));
});

// Even volume is remembered in the app's storage, so put it back for the next test.
test.afterEach(async () => {
  await page?.evaluate(() => localStorage.removeItem('even')).catch(() => {});
  await app?.close();
});

/** Integrated loudness in LUFS, measured with the Engine's ffmpeg. */
function loudness(file) {
  const ffmpeg = path.join(path.dirname(ffprobe), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  const out = require('node:child_process').spawnSync(ffmpeg, ['-nostats', '-i', file, '-map', '0:a', '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return Number([...out.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop()[1]);
}

const ffprobe = path.join(__dirname, '..', 'engine', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
/** The width and height of a file's embedded Cover art, or null if it has none. */
/** The file's tags, as ffprobe reads them, with lower-case keys. */
function tags(file) {
  const out = execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file], { encoding: 'utf8' });
  return Object.fromEntries(Object.entries(JSON.parse(out).format.tags || {}).map(([k, v]) => [k.toLowerCase(), v]));
}

function coverArt(file) {
  const out = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height:stream_disposition=attached_pic', '-of', 'json', file], { encoding: 'utf8' });
  const pic = JSON.parse(out).streams.find((s) => s.disposition?.attached_pic === 1);
  return pic ? { width: pic.width, height: pic.height } : null;
}

const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });

async function convert(link, format = 'mp3') {
  await page.fill('#link', link);
  if (format !== 'mp3') {
    await page.click('#more-formats summary');
    await page.check(`input[value="${format}"]`);
  }
  await page.click('#convert');
}

test('converts a SoundCloud song to MP3', async () => {
  await expect(page.locator('h1#ready-title')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'light' });
  await shot('1-ready');
  // Riplay follows the Windows light/dark setting; keep a dark-mode screenshot for review.
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('1-ready-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await convert(SOUNDCLOUD);
  await expect(page.locator('#working')).toBeVisible();
  await shot('2-looking-up');
  await expect(page.locator('#work-status')).toContainText(/Downloading|Turning/, { timeout: 60_000 });
  await shot('3-working');
  await expect(page.locator('#done')).toBeVisible({ timeout: 120_000 });
  await shot('4-done');
  // SoundCloud gives the artist, so the name is "Artist - Title", and the song has Cover art.
  expect(fs.readdirSync(outDir)).toEqual(['Forss - Flickermood.mp3']);
  await expect(page.locator('#done-name')).toHaveText('Forss - Flickermood.mp3');
  expect(coverArt(path.join(outDir, 'Forss - Flickermood.mp3'))).not.toBeNull();
  // Play opens the song's real path, and refuses a folder put in its place.
  const song = path.join(outDir, 'Forss - Flickermood.mp3');
  await app.evaluate(({ shell }) => { shell.openPath = async (file) => { globalThis.opened = file; return ''; }; });
  await page.click('#play');
  await expect.poll(() => app.evaluate(() => globalThis.opened)).toBe(fs.realpathSync.native(song));
  fs.renameSync(song, `${song}.bak`);
  fs.mkdirSync(song);
  expect(await page.evaluate(() => window.riplay.play(0))).toMatch(/couldn’t open/);
  fs.rmdirSync(song);
  fs.renameSync(`${song}.bak`, song);
  // The page can only ask for files this Conversion saved.
  expect(await page.evaluate(() => window.riplay.play(5))).toMatch(/couldn’t open/);
});

test('other formats change the button and the file', async () => {
  await page.fill('#link', SOUNDCLOUD);
  await page.click('#more-formats summary');
  await page.check('input[value="flac"]');
  await expect(page.locator('#convert')).toHaveText('Convert to FLAC');
  await shot('5-other-formats');
  await page.click('#convert');
  await expect(page.locator('#done')).toBeVisible({ timeout: 150_000 });
  expect(fs.readdirSync(outDir).some((f) => f.endsWith('.flac'))).toBe(true);
  expect(coverArt(path.join(outDir, fs.readdirSync(outDir).find((f) => f.endsWith('.flac'))))).not.toBeNull();
});

test('Even volume levels the song, keeps its Cover art, and is remembered', async () => {
  await expect(page.locator('#even')).not.toBeChecked();
  await page.check('#even');
  await shot('5-even-volume');
  await convert(SOUNDCLOUD);
  await expect(page.locator('#work-status')).toContainText('Making the volume even', { timeout: 120_000 });
  await expect(page.locator('#done')).toBeVisible({ timeout: 120_000 });
  const file = path.join(outDir, 'Forss - Flickermood.mp3');
  expect(Math.abs(loudness(file) + 14)).toBeLessThanOrEqual(1);
  expect(coverArt(file)).not.toBeNull();
  // Relaunch: the box stays ticked.
  await app.close();
  app = await launch();
  app.process().stderr.on('data', (d) => process.env.DEBUG_APP && process.stderr.write(d));
  page = await app.firstWindow();
  await expect(page.locator('#even')).toBeChecked();
});

test('Recent songs lists a converted song after a relaunch, and only songs still in the Riplay folder', async () => {
  await expect(page.locator('#recent')).toBeHidden();
  await convert(SOUNDCLOUD);
  await expect(page.locator('#done')).toBeVisible({ timeout: 120_000 });
  await app.close();
  app = await launch();
  app.process().stderr.on('data', (d) => process.env.DEBUG_APP && process.stderr.write(d));
  page = await app.firstWindow();
  await page.setViewportSize({ width: 640, height: 900 }).catch(() => {});
  await expect(page.locator('#recent')).toBeVisible();
  await expect(page.locator('#recent-list li')).toHaveCount(1);
  await expect(page.locator('#recent-list .recent-name')).toHaveText('Forss - Flickermood.mp3');
  await shot('5-recent-songs');
  // Play and Show in folder hand the shell the song's real path, not the one in the list.
  const real = fs.realpathSync.native(path.join(outDir, 'Forss - Flickermood.mp3'));
  expect(real).not.toBe(path.join(outDir, 'Forss - Flickermood.mp3'));
  await app.evaluate(({ shell }) => {
    shell.openPath = async (file) => { globalThis.opened = file; return ''; };
    shell.showItemInFolder = (file) => { globalThis.shown = file; };
  });
  await page.click('#recent-list button:has-text("Play")');
  await expect.poll(() => app.evaluate(() => globalThis.opened)).toBe(real);
  await page.click('#recent-list button:has-text("Show in folder")');
  await expect.poll(() => app.evaluate(() => globalThis.shown)).toBe(real);
  // The page can only ask for songs in the list it was given.
  expect(await page.evaluate(() => window.riplay.playRecent(5))).toMatch(/couldn’t open/);
  // A song moved out of the Riplay folder drops out of the list.
  fs.renameSync(path.join(outDir, 'Forss - Flickermood.mp3'), path.join(userData, 'moved.mp3'));
  await page.reload();
  await expect(page.locator('#recent')).toBeHidden();
});

test('fills the link from the clipboard', async () => {
  await app.evaluate(({ clipboard }, link) => clipboard.writeText(link), SOUNDCLOUD);
  await page.click('#paste');
  await expect(page.locator('#link')).toHaveValue(SOUNDCLOUD);
});

test('explains a bad link without starting', async () => {
  await convert('not a link');
  await expect(page.locator('#link-error')).toBeVisible();
  await shot('6-bad-link');
});

test('explains a page with no sound', async () => {
  await convert('https://example.com/');
  await expect(page.locator('#error')).toBeVisible({ timeout: 60_000 });
  await shot('7-error');
});

test('asks before converting a Playlist, and Cancel goes back', async () => {
  await convert(SOUNDCLOUD_SET);
  await expect(page.locator('#playlist')).toBeVisible({ timeout: 60_000 });
  await shot('8-playlist');
  await expect(page.locator('#playlist-trim')).toBeHidden();
  await page.click('#playlist button[value="cancel"]');
  await expect(page.locator('#ready')).toBeVisible();
  // With a trim set, it says the whole Playlist won't be trimmed.
  await page.click('#more-options summary');
  await page.fill('#trim-start', '0:10');
  await page.click('#convert');
  await expect(page.locator('#playlist-trim')).toBeVisible({ timeout: 60_000 });
  await page.click('#playlist button[value="cancel"]');
});

test('Cancel stops a Conversion', async () => {
  await convert(SOUNDCLOUD, 'wav');
  await expect(page.locator('#work-status')).toContainText(/Downloading|Turning|Starting/, { timeout: 60_000 });
  await page.click('#cancel');
  await expect(page.locator('#ready')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#link')).toBeFocused();
});

test('Cancel during the lookup never starts the Conversion', async () => {
  await convert(SOUNDCLOUD);
  await page.click('#cancel');
  await expect(page.locator('#ready')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(8_000);
  await expect(page.locator('#ready')).toBeVisible();
  expect(fs.readdirSync(outDir)).toEqual([]);
});

// YouTube often blocks CI machines, so this one may fail there; on a home PC it should pass.
test('converts a YouTube video', async () => {
  test.skip(process.env.SKIP_YOUTUBE === '1', 'YouTube skipped');
  await convert(YOUTUBE);
  await expect(page.locator('#done:not([hidden]), #error:not([hidden])')).toBeVisible({ timeout: 150_000 });
  if (await page.locator('#error').isVisible()) {
    await shot('9-youtube-error');
    console.log('YouTube error shown:', await page.locator('#error-message').textContent());
  }
  await expect(page.locator('#done')).toBeVisible();
  // YouTube thumbnails are wide; the Cover art is cropped to a square.
  const art = coverArt(path.join(outDir, 'Me at the zoo.mp3'));
  expect(art && art.width === art.height).toBe(true);
});

test('splits a full-album YouTube video into one song per Chapter', async () => {
  test.skip(process.env.SKIP_YOUTUBE === '1', 'YouTube skipped');
  test.setTimeout(600_000);
  await convert(ALBUM);
  await expect(page.locator('#work-status')).toContainText('Splitting into 9 songs', { timeout: 400_000 });
  await expect(page.locator('#done')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('#done-title')).toHaveText('Saved 9 songs');
  // Album chapters keep their own names: no Change the name box.
  await expect(page.locator('#rename')).toBeHidden();
  await shot('8-album-chapters');
  const files = fs.readdirSync(outDir).sort();
  expect(files).toHaveLength(9);
  expect(files[0]).toBe('01 Vividry - My World.mp3');
  expect(files[8]).toBe('09 Vividry - High Time.mp3');
  const first = path.join(outDir, files[0]);
  expect(tags(first)).toMatchObject({ title: 'Vividry - My World', track: '1/9' });
  expect(tags(first).album).toMatch(/Your Good Lies/);
  expect(coverArt(first)).not.toBeNull();
  // Each song is its Chapter's length, about 188 seconds for the first.
  const seconds = Number(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', first], { encoding: 'utf8' }));
  expect(Math.abs(seconds - 188)).toBeLessThan(2);
  // Every song goes into Recent songs, first song at the bottom.
  await page.click('#again');
  await expect(page.locator('#recent-list li')).toHaveCount(9);
  await expect(page.locator('#recent-list .recent-name').first()).toHaveText('09 Vividry - High Time.mp3');
});

test('fixes the song name on the done screen', async () => {
  await convert(SOUNDCLOUD, 'm4a');
  await expect(page.locator('#done')).toBeVisible({ timeout: 120_000 });
  await page.click('#rename summary');
  await expect(page.locator('#rename-artist')).toHaveValue('Forss');
  await expect(page.locator('#rename-title')).toHaveValue('Flickermood');
  // No title: explained, nothing changed.
  await page.fill('#rename-title', '  ');
  await page.click('#rename-save');
  await expect(page.locator('#rename-error')).toHaveText('Type the song’s title first.');
  expect(fs.readdirSync(outDir)).toEqual(['Forss - Flickermood.m4a']);
  // Saving the same name keeps the file name, with no "(2)".
  await page.fill('#rename-title', 'Flickermood');
  await page.click('#rename-save');
  await expect(page.locator('#rename-note')).toHaveText('Name saved: Forss - Flickermood.m4a');
  expect(fs.readdirSync(outDir)).toEqual(['Forss - Flickermood.m4a']);
  // A new name with characters files can't have.
  await page.click('#rename summary');
  await page.fill('#rename-title', 'Flickermood: Remastered?');
  await shot('9-fix-name');
  await page.click('#rename-save');
  const renamed = 'Forss - Flickermood\uff1a Remastered\uff1f.m4a';
  await expect(page.locator('#done-name')).toHaveText(renamed);
  expect(fs.readdirSync(outDir)).toEqual([renamed]);
  expect(tags(path.join(outDir, renamed))).toMatchObject({ artist: 'Forss', title: 'Flickermood: Remastered?' });
  expect(coverArt(path.join(outDir, renamed))).not.toBeNull();
  // No artist: just the title, and the artist tag goes.
  await page.click('#rename summary');
  await page.fill('#rename-artist', '');
  await page.click('#rename-save');
  const titleOnly = 'Flickermood\uff1a Remastered\uff1f.m4a';
  await expect(page.locator('#done-name')).toHaveText(titleOnly);
  expect(fs.readdirSync(outDir)).toEqual([titleOnly]);
  expect(tags(path.join(outDir, titleOnly)).artist).toBeUndefined();
  // A broken shortcut and another song already have the name: the next free name, and saving it again keeps it.
  const saveTitle = async (title) => {
    await page.click('#rename summary');
    await page.fill('#rename-title', title);
    await page.click('#rename-save');
  };
  fs.symlinkSync(path.join(outDir, 'nowhere.m4a'), path.join(outDir, 'Taken.m4a'));
  fs.writeFileSync(path.join(outDir, 'Taken (2).m4a'), '');
  await saveTitle('Taken');
  await expect(page.locator('#done-name')).toHaveText('Taken (3).m4a');
  await saveTitle('Taken');
  await expect(page.locator('#rename-note')).toHaveText('Name saved: Taken (3).m4a');
  fs.rmSync(path.join(outDir, 'Taken.m4a'));
  fs.rmSync(path.join(outDir, 'Taken (2).m4a'));
  // A shortcut to the song under another name is not the song's own name.
  fs.symlinkSync(path.join(outDir, 'Taken (3).m4a'), path.join(outDir, 'Linked.m4a'));
  await saveTitle('Linked');
  await expect(page.locator('#done-name')).toHaveText('Linked (2).m4a');
  expect(fs.lstatSync(path.join(outDir, 'Linked.m4a')).isSymbolicLink()).toBe(true);
  fs.rmSync(path.join(outDir, 'Linked.m4a'));
  // Only the capitals change.
  await saveTitle('Solo');
  await expect(page.locator('#done-name')).toHaveText('Solo.m4a');
  await saveTitle('SOLO');
  await expect(page.locator('#done-name')).toHaveText('SOLO.m4a');
  expect(fs.readdirSync(outDir)).toEqual(['SOLO.m4a']);
  await saveTitle('Flickermood: Remastered?');
  await expect(page.locator('#done-name')).toHaveText(titleOnly);
  expect(fs.readdirSync(outDir)).toEqual([titleOnly]);
  // Play opens the renamed song, and Recent songs shows the new name.
  await app.evaluate(({ shell }) => { shell.openPath = async (file) => { globalThis.opened = file; return ''; }; });
  await page.click('#play');
  await expect.poll(() => app.evaluate(() => globalThis.opened)).toBe(fs.realpathSync.native(path.join(outDir, titleOnly)));
  await page.click('#again');
  await expect(page.locator('#recent-list .recent-name')).toHaveText([titleOnly]);
  // The page can't rename anything else.
  expect(await page.evaluate(() => window.riplay.rename(1, { title: 'x' }))).toHaveProperty('error');
});

test('trims the start and end of a song', async () => {
  // A time Riplay can't read is explained by the box, and nothing starts.
  await page.fill('#link', SOUNDCLOUD);
  await page.click('#more-options summary');
  await page.fill('#trim-start', 'soon');
  await page.click('#convert');
  await expect(page.locator('#trim-error')).toHaveText('Riplay can’t read that time. Type it like 0:45 or 1:02:30.');
  await expect(page.locator('#trim-start')).toBeFocused();
  await expect(page.locator('#ready')).toBeVisible();
  await page.fill('#trim-start', '0:40');
  await page.fill('#trim-end', '0:10');
  await page.click('#convert');
  await expect(page.locator('#trim-error')).toHaveText('End at has to be later than Start at.');
  await expect(page.locator('#trim-end')).toHaveAttribute('aria-invalid', 'true');
  // A Start at past the end of the song is caught once it's downloaded, as sites can give the wrong length.
  await page.fill('#trim-start', '59:00');
  await page.fill('#trim-end', '');
  await page.click('#convert');
  await expect(page.locator('#trim-error')).toContainText(/^That video is only \d+:\d\d long, so Start at has to be earlier than that\.$/, { timeout: 120_000 });
  await expect(page.locator('#ready')).toBeVisible();
  expect(fs.readdirSync(outDir)).toEqual([]);
  // The times were for that link: a different link starts without them.
  await page.fill('#link', 'https://example.com/another');
  await expect(page.locator('#trim-start')).toHaveValue('');
  await page.fill('#link', SOUNDCLOUD);
  // 0:10 to 0:40 keeps 30 seconds, with the Cover art and tags.
  await page.click('#more-options summary');
  await page.fill('#trim-start', '0:10');
  await page.fill('#trim-end', '0:40');
  await shot('10-trim');
  // Convert pressed twice before the times are checked still saves one song.
  await page.evaluate(() => { const form = document.getElementById('form'); form.requestSubmit(); form.requestSubmit(); });
  await expect(page.locator('#done')).toBeVisible({ timeout: 120_000 });
  const files = fs.readdirSync(outDir);
  expect(files).toEqual(['Forss - Flickermood.mp3']);
  const file = path.join(outDir, files[0]);
  const seconds = Number(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }));
  expect(Math.abs(seconds - 30)).toBeLessThan(0.5);
  expect(coverArt(file)).not.toBeNull();
  expect(tags(file)).toMatchObject({ title: 'Flickermood' });
  // The boxes are cleared for the next link.
  await page.click('#again');
  await expect(page.locator('#trim-start')).toHaveValue('');
  await expect(page.locator('#trim-end')).toHaveValue('');
  expect(await page.locator('#more-options').evaluate((d) => d.open)).toBe(false);
});

test('converts a Link list in order, and lists the Link that didn’t work', async () => {
  await page.fill('#link', SOUNDCLOUD);
  await page.click('#list-toggle');
  // The link already typed becomes the first line, and More options is hidden.
  await expect(page.locator('#links')).toHaveValue(`${SOUNDCLOUD}\n`);
  await expect(page.locator('#more-options')).toBeHidden();
  await expect(page.locator('#list-toggle')).toHaveText('Convert one link');
  // A link typed in the single box after that goes at the top of the list.
  await page.click('#list-toggle');
  await page.fill('#link', 'https://soundcloud.com/forss/city-ports');
  await page.click('#list-toggle');
  await expect(page.locator('#links')).toHaveValue(`https://soundcloud.com/forss/city-ports\n${SOUNDCLOUD}\n`);
  // Paste adds a long list whole: a link cut short could still look like a link.
  const long = Array.from({ length: 50 }, (_, i) => `https://example.com/song?${i}=${'x'.repeat(500)}`);
  await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), long.join('\n'));
  await page.click('#paste-list');
  await expect(page.locator('#links')).toHaveValue(`https://soundcloud.com/forss/city-ports\n${SOUNDCLOUD}\n${long.join('\n')}\n`);
  // A line that isn't a link is named, and nothing starts.
  await page.fill('#links', `${SOUNDCLOUD}\nnot a link\n`);
  await page.click('#convert');
  await expect(page.locator('#links-error')).toHaveText('Line 2 isn’t a link. Each line should be one link, starting with https://');
  await expect(page.locator('#ready')).toBeVisible();
  // Blank lines and repeats are skipped, so this is 3 Links.
  await page.fill('#links', `${SOUNDCLOUD}\n\nhttps://soundcloud.com/forss/city-ports\n${SOUNDCLOUD}\nhttps://example.com/\n`);
  await shot('11-link-list');
  await page.click('#convert');
  await expect(page.locator('#work-link')).toHaveText(/^Link \d of 3$/);
  await expect(page.locator('#done')).toBeVisible({ timeout: 240_000 });
  await shot('12-link-list-done');
  await expect(page.locator('#done-title')).toHaveText('Saved 2 songs');
  expect(fs.readdirSync(outDir).sort()).toEqual(['Forss - City Ports.mp3', 'Forss - Flickermood.mp3']);
  await expect(page.locator('#failed')).toBeVisible();
  await expect(page.locator('#failed-title')).toHaveText('This link didn’t work');
  await expect(page.locator('#failed-list li')).toHaveCount(1);
  await expect(page.locator('#failed-list .failed-link')).toHaveText('https://example.com/');
  await expect(page.locator('#rename')).toBeHidden();
  await page.click('#copy-failed');
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(copied).toContain('3 links, 2 songs saved');
  expect(copied).toContain('Link: https://example.com/');
  // Convert another goes back to one Link.
  await page.click('#again');
  await expect(page.locator('#one-box')).toBeVisible();
  await expect(page.locator('#list-box')).toBeHidden();
  await expect(page.locator('#links')).toHaveValue('');
});

test('asks once about the Playlists in a Link list, and Cancel goes back', async () => {
  await page.click('#list-toggle');
  await page.fill('#links', `${SOUNDCLOUD}\n${SOUNDCLOUD_SET}`);
  await page.click('#convert');
  await expect(page.locator('#playlist')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('#playlist-title')).toHaveText('One link is a playlist');
  await expect(page.locator('#playlist-text')).toHaveText(/^2 links, \d+ songs in all\. One of them is a playlist\. Do you want all the songs\?$/);
  await shot('13-link-list-playlist');
  await page.click('#playlist button[value="cancel"]');
  await expect(page.locator('#ready')).toBeVisible();
  await expect(page.locator('#list-box')).toBeVisible();
  expect(fs.readdirSync(outDir)).toEqual([]);
});

test('lists every Link’s reason when none of a Link list works', async () => {
  await page.click('#list-toggle');
  await page.fill('#links', 'https://example.com/\nhttps://example.com/another');
  await page.click('#convert');
  await expect(page.locator('#error')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('#error-message')).toHaveText('None of the links worked.');
  await expect(page.locator('#error-failed li')).toHaveCount(2);
  await expect(page.locator('#error-failed .failed-link')).toHaveText(['https://example.com/', 'https://example.com/another']);
  await expect(page.locator('#different')).toHaveText('Change the links');
  await shot('14-link-list-failed');
});
