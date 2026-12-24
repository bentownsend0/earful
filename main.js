const { app, BrowserWindow, ipcMain, shell, clipboard, nativeTheme } = require('electron');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { StringDecoder } = require('node:string_decoder');
const engine = require('./src/engine');

const isWindows = process.platform === 'win32';
const engineDir = app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(__dirname, 'engine');
const bundled = (name) => {
  const file = path.join(engineDir, isWindows ? `${name}.exe` : name);
  return fs.existsSync(file) ? file : null;
};
// In development, fall back to yt-dlp and ffmpeg on PATH. Installed copies only run the bundled Engine.
const ytdlp = bundled('yt-dlp') || (app.isPackaged ? null : 'yt-dlp');
const ffmpeg = bundled('ffmpeg');
const deno = bundled('deno');
const outDir = process.env.RIPLAY_OUT_DIR || path.join(app.getPath('music'), 'Riplay');

let win;
let job = null; // the conversion or lookup in progress: { cancelled, child }
let saved = []; // files from the last finished Conversion; the renderer refers to them by index

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

// Keep yt-dlp current (ADR 0003). Conversions wait for this, up to 60s. RIPLAY_NO_UPDATE lets CI test the pinned Engine.
let updater = null;
const engineReady = new Promise((resolve) => {
  if (!bundled('yt-dlp') || process.env.RIPLAY_NO_UPDATE) return resolve();
  updater = execFile(ytdlp, [...engine.BASE, '-U'], { timeout: 60_000, windowsHide: true }, () => resolve());
});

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

  // Silent self-update from GitHub Releases, installed when Riplay closes (ADR 0004).
  if (app.isPackaged && !process.env.RIPLAY_NO_UPDATE) {
    require('electron-updater').autoUpdater.checkForUpdates().catch(() => {});
  }
});

// Closing mid-Conversion: stop yt-dlp and ffmpeg first, so nothing is left running or holding the Engine files.
app.on('window-all-closed', () => {
  const children = [job?.child, updater].filter(running);
  if (children.length === 0) return app.quit();
  if (job) job.cancelled = true;
  let left = children.length;
  for (const child of children) {
    child.once('close', () => { if (--left === 0) app.quit(); });
    kill(child);
  }
  setTimeout(() => app.quit(), 5_000);
});
