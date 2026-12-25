const { app, BrowserWindow, ipcMain, shell, clipboard, nativeTheme, net } = require('electron');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { StringDecoder } = require('node:string_decoder');
const engine = require('./src/engine');
const trust = require('./src/trust');

const isWindows = process.platform === 'win32';
const engineDir = app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(__dirname, 'engine');
const bundled = (name) => {
  const file = path.join(engineDir, isWindows ? `${name}.exe` : name);
  return fs.existsSync(file) ? file : null;
};
// In development, fall back to yt-dlp and ffmpeg on PATH. Installed copies only run the bundled Engine.
let ytdlp = bundled('yt-dlp') || (app.isPackaged ? null : 'yt-dlp');
const ffmpeg = bundled('ffmpeg');
const deno = bundled('deno');
const outDir = process.env.RIPLAY_OUT_DIR || path.join(app.getPath('music'), 'Riplay');

let win;
let job = null; // the conversion or lookup in progress: { cancelled, child }
let saved = []; // files from the last finished Conversion; the renderer refers to them by index

const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

// Keep yt-dlp current (ADR 0003). Conversions wait for this, up to 60s. RIPLAY_NO_UPDATE lets CI test the pinned Engine.
// On Mac the app bundle is sealed by its signature and replaced by updates, so yt-dlp runs and updates a copy in
// user data (ADR 0006). If that copy can't be made, Riplay runs the bundled one but never updates it.
let updater = null;
const engineReady = (async () => {
  if (!primary || !bundled('yt-dlp')) return;
  if (!isWindows && app.isPackaged) {
    try {
      ytdlp = await ytdlpCopy(ytdlp);
    } catch (e) {
      console.error(e); // not update.log: user data may be the unsafe folder
      return;
    }
  }
  if (process.env.RIPLAY_NO_UPDATE) return;
  await new Promise((resolve) => {
    updater = execFile(ytdlp, [...engine.BASE, '-U'], { timeout: 60_000, windowsHide: true }, () => resolve());
  });
})();

function execText(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 30_000 }, (e, stdout) => (e ? reject(e) : resolve(stdout.trim())));
  });
}

// Only trusts a plain file or folder this user owns that nobody else can write to.
function ours(file, kind) {
  try {
    const st = fs.lstatSync(file);
    return st[kind]() && !st.isSymbolicLink() && st.uid === process.getuid() && (st.mode & 0o022) === 0;
  } catch {
    return false;
  }
}

// Also checks every folder up to and including the home folder, and that no ACL lets anyone else in (macOS ACLs
// bypass mode bits). Anything outside the home folder is refused.
async function oursAll(file, kind) {
  const home = app.getPath('home');
  if (!file.startsWith(home + path.sep)) return false;
  const chain = [];
  for (let dir = path.dirname(file); dir.startsWith(home + path.sep); dir = path.dirname(dir)) chain.push(dir);
  chain.push(home);
  if (!ours(file, kind) || !chain.every((dir) => ours(dir, 'isDirectory'))) return false;
  const listing = await execText('/bin/ls', ['-lde', file, ...chain]).catch(() => null);
  return listing !== null && !engine.aclAllows(listing);
}

async function ytdlpCopy(bundledFile) {
  const dir = path.join(app.getPath('userData'), 'engine');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!(await oursAll(dir, 'isDirectory'))) throw new Error(`Refusing to use ${dir}`);
  const copy = path.join(dir, 'yt-dlp');
  const stampFile = path.join(dir, 'bundled-yt-dlp');
  const { size, mtimeMs } = fs.statSync(bundledFile);
  const stamp = `${size}:${mtimeMs}`;
  const good = (await oursAll(copy, 'isFile')) && (fs.statSync(copy).mode & 0o100) !== 0;
  let lastStamp = null;
  try { lastStamp = fs.readFileSync(stampFile, 'utf8'); } catch { /* first run */ }
  if (good && lastStamp === stamp) return copy;
  // A new Riplay version brought a different yt-dlp. Keep the copy if it has already updated past it.
  // If either can't report its version, keep the copy, run the bundled one (not updated) this time, and compare again
  // next launch.
  const mine = good && await execText(copy, ['--version']).catch(() => {
    throw new Error('Could not read the version of the yt-dlp copy');
  });
  if (mine) {
    const shipped = await execText(bundledFile, ['--version']).catch(() => null);
    if (!shipped) throw new Error('Could not read the version of the bundled yt-dlp');
    if (!engine.versionNewer(shipped, mine)) {
      fs.writeFileSync(stampFile, stamp);
      return copy;
    }
  }
  const tmp = path.join(dir, `.yt-dlp-${process.pid}-${Date.now()}`);
  try {
    fs.copyFileSync(bundledFile, tmp, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, copy); // atomic replace
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  fs.writeFileSync(stampFile, stamp);
  return copy;
}

const NO_ENGINE = 'Riplay is missing a part it needs. Reinstall Riplay, then try again.';

// Starts a job straight away, so Cancel works even while the Engine is still updating.
function startJob() {
  let stop;
  job = { cancelled: false, child: null, stopped: new Promise((resolve) => { stop = resolve; }) };
  job.stop = stop;
  return job;
}

// Wait for the Engine update, but stop waiting the moment he presses Cancel.
const ready = (current) => Promise.race([engineReady, current.stopped]);

function run(current, args, { onLine, timeout } = {}) {
  return new Promise((resolve) => {
    if (current.cancelled) return resolve({ cancelled: true, stdout: '', stderr: '' });
    if (!ytdlp) return resolve({ code: 1, stdout: '', stderr: NO_ENGINE });
    const child = spawn(ytdlp, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    current.child = child;
    let stdout = '';
    let stderr = '';
    const timer = timeout && setTimeout(() => { stderr += '\nRiplay: timed out'; kill(child); }, timeout);
    const reader = (keep) => {
      let buffer = '';
      const decoder = new StringDecoder('utf8'); // keeps characters split across chunks intact
      return (chunk) => {
        const text = decoder.write(chunk);
        if (keep === 'out') stdout += text; else stderr = (stderr + text).slice(-20_000);
        buffer += text;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        if (onLine) lines.forEach(onLine);
      };
    };
    child.stdout.on('data', reader('out'));
    child.stderr.on('data', reader('err'));
    child.on('error', (err) => { stderr += `\n${err.message}`; });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, cancelled: current.cancelled, stdout, stderr });
    });
  });
}

// yt-dlp starts ffmpeg as a child, so on Windows kill the whole tree.
const running = (child) => child && child.exitCode === null && child.signalCode === null;

function kill(child) {
  if (!isWindows) return child.kill('SIGTERM');
  execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, (err) => { if (err) child.kill(); });
}

// Only answer our own page, never anything else that ends up in the window.
const pagePath = path.join(__dirname, 'renderer', 'index.html').toLowerCase();
const fromPage = (url) => {
  try { return url.startsWith('file:') && fileURLToPath(url).toLowerCase() === pagePath; } catch { return false; }
};
const handle = (name, fn) => ipcMain.handle(name, (event, ...args) => {
  if (!fromPage(event.senderFrame?.url || '')) throw new Error('Not allowed');
  return fn(event, ...args);
});

let probed = null; // the last Link looked up, so a Playlist can't grow past the count he agreed to

handle('probe', async (_e, link) => {
  const url = engine.checkLink(link);
  const current = startJob();
  await ready(current);
  const result = await run(current, engine.probeArgs(url, deno), { timeout: 90_000 });
  if (result.cancelled) return { cancelled: true };
  if (result.code !== 0) throw new Error(result.stderr === NO_ENGINE ? NO_ENGINE : engine.friendlyError(result.stderr));
  probed = { url, ...engine.readProbe(url, result.stdout) };
  return probed;
});

handle('convert', async (event, { link, format, playlist }) => {
  const url = engine.checkLink(link);
  const current = startJob();
  const known = probed?.url === url ? probed : null;
  const many = playlist === true && known?.isPlaylist === true;
  // "Just this song" on a playlist Link converts the one song's own address.
  const source = !many && known?.singleUrl ? known.singleUrl : url;
  saved = [];
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-'));
  const workDir = path.join(scratch, 'out');
  try {
    fs.mkdirSync(outDir, { recursive: true });
    await ready(current);
    const args = engine.convertArgs({ url: source, format, playlist: many, count: known?.count, workDir, tempDir: path.join(scratch, 'tmp'), ffmpeg, deno });
    const result = await run(current, args, {
      onLine: (line) => {
        const update = engine.parseLine(line);
        if (update) event.sender.send('progress', update);
      },
    });
    if (result.cancelled) return { cancelled: true };
    // Keep only finished files in the chosen Format (a failed conversion can leave the original behind),
    // and move them into the Riplay folder without replacing anything already there.
    const finished = fs.existsSync(workDir) ? fs.readdirSync(workDir, { withFileTypes: true }) : [];
    const files = finished.filter((f) => f.isFile() && f.name.toLowerCase().endsWith(`.${format}`)).map((f) => f.name).sort();
    for (const name of files) saved.push(moveFile(path.join(workDir, name), engine.savedName(name)));
    if (saved.length === 0) {
      const message = result.stderr === NO_ENGINE ? NO_ENGINE : engine.friendlyError(result.stderr);
      throw Object.assign(new Error(message), { details: result.stderr });
    }
    return { names: saved.map((file) => path.basename(file)) };
  } catch (err) {
    // Electron drops custom properties, so carry details inside the message.
    throw new Error(JSON.stringify({ message: err.message, details: (err.details || err.stack || '').slice(-4000) }));
  } finally {
    fs.rm(scratch, { recursive: true, force: true }, () => {});
  }
});

// Copy with no-replace rather than rename: rename overwrites on Windows and fails across drives.
// If a file with that name appears in the meantime, try the next free name.
function moveFile(from, name) {
  for (;;) {
    const target = path.join(outDir, engine.freeName(name, (n) => fs.existsSync(path.join(outDir, n))));
    try {
      fs.copyFileSync(from, target, fs.constants.COPYFILE_EXCL);
      fs.rmSync(from);
      return target;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

handle('cancel', () => {
  if (!job) return;
  job.cancelled = true;
  job.stop();
  if (running(job.child)) kill(job.child);
});

// The renderer can only open files this Conversion made, picked by index. Returns an error message or ''.
const savedFile = (index) => saved[Number.isInteger(index) ? index : -1];
const CANT_OPEN = 'Windows couldn\u2019t open that file. It may have been moved or deleted.';
handle('play', async (_e, index) => {
  const file = savedFile(index);
  if (!file || !fs.existsSync(file)) return CANT_OPEN;
  return (await shell.openPath(file)) && CANT_OPEN;
});
handle('show-file', (_e, index) => {
  const file = savedFile(index);
  if (!file || !fs.existsSync(file)) return CANT_OPEN;
  shell.showItemInFolder(file);
  return '';
});
handle('open-folder', async () => {
  const problem = 'Windows couldn\u2019t open the Riplay folder.';
  try { fs.mkdirSync(outDir, { recursive: true }); } catch { return problem; }
  return (await shell.openPath(outDir)) && problem;
});
// Electron 45 made clipboard reads async.
handle('read-clipboard', async () => String(await clipboard.readText()).slice(0, 2000));
handle('copy', (_e, text) => clipboard.writeText(String(text).slice(0, 10_000)));

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 640,
    height: 720,
    minWidth: 520,
    minHeight: 640,
    title: 'Riplay',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1F1420' : '#F8F5F7',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // shortcut: Windows only until the Mac updater lands (ticket 12).
  if (isWindows && app.isPackaged && !process.env.RIPLAY_NO_UPDATE) selfUpdate().catch(logUpdate);
});

// Kept small and local so Ben can ask for it when an update doesn't arrive.
function logUpdate(e) {
  try {
    const file = path.join(app.getPath('userData'), 'update.log');
    if (fs.existsSync(file) && fs.statSync(file).size > 100_000) fs.rmSync(file);
    fs.appendFileSync(file, `${new Date().toISOString()} ${e?.stack || e}\n`);
  } catch { /* logging must never break the app */ }
}

// Silent self-update from GitHub Releases, installed when Riplay closes (ADRs 0004 and 0005).
// Only a release signed with the Release key, first seen here 3+ days ago, whose downloaded installer matches the
// signed hash. Riplay downloads and starts the installer itself, so nothing unsigned decides what runs.
let verifiedInstaller = null;

// Streams a download with a size cap and a timeout, into memory or (with `file`) to disk.
async function download(url, { max, timeoutMs, file }) {
  const res = await net.fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const out = file ? await fs.promises.open(file, 'w') : null;
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of res.body) {
      if ((size += chunk.length) > max) throw new Error(`Too large: ${url}`);
      if (out) await out.write(chunk); else chunks.push(chunk);
    }
  } finally {
    await out?.close();
  }
  return out ? file : Buffer.concat(chunks);
}

async function selfUpdate() {
  const get = (url) => download(url, { max: 1_000_000, timeoutMs: 30_000 }); // metadata is a few KB
  const release = JSON.parse(await get('https://api.github.com/repos/bentownsend0/riplay/releases/latest'));
  const asset = (name) => release.assets?.find((a) => a.name === name)?.browser_download_url;
  if (!asset('latest.yml') || !asset('latest.yml.sig')) return;
  const [yml, sig] = await Promise.all([get(asset('latest.yml')), get(asset('latest.yml.sig'))]);
  const seenFile = path.join(app.getPath('userData'), 'update-seen.json');
  let seen = null;
  try { seen = JSON.parse(fs.readFileSync(seenFile, 'utf8')); } catch { /* first check */ }
  const picked = trust.pickUpdate({ yml, sig, current: app.getVersion(), seen });
  if (picked.seen !== seen) {
    fs.writeFileSync(`${seenFile}.tmp`, JSON.stringify(picked.seen));
    fs.renameSync(`${seenFile}.tmp`, seenFile); // atomic, so a crash can't leave a half-written record
  }
  const update = picked.update;
  if (!update || !asset(update.path)) return;
  const dir = path.join(app.getPath('userData'), 'update');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir);
  const file = await download(asset(update.path), { max: 500_000_000, timeoutMs: 30 * 60_000, file: path.join(dir, update.path) });
  if ((await trust.fileSha512(file)) === update.sha512) verifiedInstaller = file;
  else logUpdate(`Downloaded ${update.path} does not match the signed sha512`);
}

// Runs once. With a verified installer, start it (silent, per-user, no elevation) and quit so it can replace Riplay.
let quitting = false;
function quit() {
  if (quitting) return;
  quitting = true;
  if (!verifiedInstaller) return app.quit();
  const child = spawn(verifiedInstaller, ['--updated', '/S'], { detached: true, stdio: 'ignore' });
  child.once('spawn', () => { child.unref(); app.quit(); });
  child.once('error', (e) => { logUpdate(e); app.quit(); }); // retried after the next launch's check
}

// Closing mid-Conversion: stop yt-dlp and ffmpeg first, so nothing is left running or holding the Engine files.
app.on('window-all-closed', () => {
  const children = [job?.child, updater].filter(running);
  if (children.length === 0) return quit();
  if (job) job.cancelled = true;
  let left = children.length;
  for (const child of children) {
    child.once('close', () => { if (--left === 0) quit(); });
    kill(child);
  }
  setTimeout(quit, 5_000);
});
