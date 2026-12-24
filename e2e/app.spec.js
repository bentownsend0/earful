// Drives the real app. Set RIPLAY_EXE to test an installed build; otherwise runs from source.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const shots = path.join(__dirname, '..', 'test-results', 'screens');
const SOUNDCLOUD = 'https://soundcloud.com/forss/flickermood';
const SOUNDCLOUD_SET = 'https://soundcloud.com/forss/sets/soulhack';
const YOUTUBE = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'; // "Me at the zoo", 19 seconds

let app, page, outDir;

test.beforeEach(async () => {
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-e2e-'));
  const env = { ...process.env, RIPLAY_OUT_DIR: outDir, RIPLAY_NO_UPDATE: '1' };
  app = process.env.RIPLAY_EXE
    ? await _electron.launch({ executablePath: process.env.RIPLAY_EXE, env })
    : await _electron.launch({ args: ['.'], env });
  page = await app.firstWindow();
  await page.setViewportSize({ width: 640, height: 720 }).catch(() => {});
  await app.evaluate(({ clipboard }) => clipboard.writeText(''));
});

test.afterEach(async () => { await app?.close(); });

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
  const files = fs.readdirSync(outDir);
  expect(files.some((f) => f.endsWith('.mp3'))).toBe(true);
  await expect(page.locator('#done-name')).toHaveText(files.find((f) => f.endsWith('.mp3')));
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
  await page.click('#playlist button[value="cancel"]');
  await expect(page.locator('#ready')).toBeVisible();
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
});
