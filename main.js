const { app, BrowserWindow, ipcMain, shell, clipboard, nativeTheme, net } = require('electron');
const { spawn, execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { StringDecoder } = require('node:string_decoder');
const engine = require('./src/engine');
const recent = require('./src/recent');
const trust = require('./src/trust');
const macUpdate = require('./src/macupdate');

const isWindows = process.platform === 'win32';
const isMac = process.platform === 'darwin';
// Only a rehearsal build (scripts/rehearse-mac-update.mjs) has this, sealed into its own package.json: a local feed,
// a test key and a short wait. Release builds never set it.
const rehearsal = app.isPackaged ? require('./package.json').riplayRehearsal : undefined;
const engineDir = app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(__dirname, 'engine');
const bundled = (name) => {
  const file = path.join(engineDir, isWindows ? `${name}.exe` : name);
  return fs.existsSync(file) ? file : null;
};
// In development, fall back to yt-dlp and ffmpeg on PATH. Installed copies only run the bundled Engine.
let ytdlp = bundled('yt-dlp') || (app.isPackaged ? null : 'yt-dlp');
const ffmpeg = bundled('ffmpeg');
const deno = bundled('deno');
const outDir = path.resolve(process.env.RIPLAY_OUT_DIR || path.join(app.getPath('music'), 'Riplay'));
// Tests use their own user data, so they never touch the real Recent songs or settings. Only with updates off:
// updates are staged in user data, so they must stay in the protected, per-user folder.
if (process.env.RIPLAY_USER_DATA && process.env.RIPLAY_NO_UPDATE) app.setPath('userData', process.env.RIPLAY_USER_DATA);

let win;
let job = null; // the conversion or lookup in progress: { cancelled, child }
let saved = []; // files from the last finished Conversion; the renderer refers to them by index
let renamable = false; // true when `saved` is one song he can fix the name of

const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

// Mac: if Riplay was reopened while the previous one's update is still installing, wait for the install to finish
// before touching the engine copy or opening a window, then restart from the new app (ADR 0006). Marks are only
// believed in an update folder nobody else can write to. If the install takes over 3 minutes, Riplay opens anyway.
const macInstallWait = (async () => {
  if (!isMac || !primary || !app.isPackaged) return false;
  const root = path.join(app.getPath('userData'), 'update');
  if (!macUpdate.installing(root) || !(await oursAll(root, 'isDirectory'))) return false;
  for (let i = 0; i < 1800 && macUpdate.installing(root); i++) await new Promise((r) => setTimeout(r, 100));
  return !macUpdate.installing(root);
})();
app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

// Keep yt-dlp current (ADR 0003). Conversions wait for this, up to 60s. RIPLAY_NO_UPDATE lets CI test the pinned Engine.
// On Mac the app bundle is sealed by its signature and replaced by updates, so yt-dlp runs and updates a copy in
// user data (ADR 0006). If that copy can't be made, Riplay runs the bundled one but never updates it.
let updater = null;
const engineReady = (async () => {
  if (!primary || (await macInstallWait) || !bundled('yt-dlp')) return;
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
    updater = spawn(ytdlp, [...engine.BASE, '-U'], { windowsHide: true, detached: !isWindows, stdio: 'ignore' });
    track(updater);
    const timer = setTimeout(() => kill(updater), 60_000);
    updater.on('error', resolve);
    updater.on('close', () => { clearTimeout(timer); resolve(); });
  });
})();

function execText(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 30_000 }, (e, stdout) => (e ? reject(e) : resolve(stdout.trim())));
  });
}

// Mac: a file is also only trusted if every folder above the home folder, up to /, is owned by root or this user
// and writable by nobody else.
function trustedAbove(home) {
  const dirs = [];
  for (let dir = path.dirname(home); ; dir = path.dirname(dir)) {
    dirs.push(dir);
    if (dir === path.dirname(dir)) break;
  }
  const ok = dirs.every((dir) => {
    try {
      const st = fs.lstatSync(dir);
      return st.isDirectory() && (st.uid === 0 || st.uid === process.getuid()) && (st.mode & 0o022) === 0;
    } catch {
      return false;
    }
  });
  return ok ? dirs : null;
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
  const above = trustedAbove(home);
  if (!above || !ours(file, kind) || !chain.every((dir) => ours(dir, 'isDirectory'))) return false;
  const listing = await execText('/bin/ls', ['-lde', file, ...chain, ...above]).catch(() => null);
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

function run(current, args, { onLine, timeout, program = ytdlp } = {}) {
  return new Promise((resolve) => {
    if (current.cancelled) return resolve({ cancelled: true, stdout: '', stderr: '' });
    if (!program) return resolve({ code: 1, stdout: '', stderr: NO_ENGINE });
    let child;
    try {
      child = spawn(program, args, { windowsHide: true, detached: !isWindows, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    } catch (err) {
      return resolve({ code: 1, stdout: '', stderr: err.message });
    }
    track(child);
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

// yt-dlp starts ffmpeg as a child, so kill the whole tree: on Windows with taskkill, elsewhere by signalling the
// child's own process group (it is spawned detached, which makes it a group leader).
const running = (child) => child && child.exitCode === null && child.signalCode === null;

// Process groups Riplay started whose leader is still running. will-quit stops them all.
const groups = new Set();
const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true; } catch { return false; } };
function track(child) {
  if (isWindows || !child.pid) return;
  groups.add(child.pid);
  // While the group has a member its ID can't be reused, so stop any stragglers now and forget it.
  child.once('close', () => {
    if (groupAlive(child.pid)) { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ } }
    groups.delete(child.pid);
  });
}

function kill(child) {
  if (!isWindows) {
    try { return process.kill(-child.pid, 'SIGTERM'); } catch { return child.kill('SIGTERM'); }
  }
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

// The Links looked up for this Conversion (one, or each in a Link list), so a Playlist can't grow past the count he
// agreed to. A lookup that isn't part of a Link list starts afresh.
const probed = new Map();

handle('probe', async (_e, link, inList) => {
  const url = engine.checkLink(link);
  if (inList !== true || probed.size >= engine.MAX_LINKS) probed.clear();
  const current = startJob();
  await ready(current);
  const result = await run(current, engine.probeArgs(url, deno), { timeout: 90_000 });
  if (result.cancelled) return { cancelled: true };
  if (result.code !== 0) {
    // The log goes with the plain reason, for Copy details.
    const message = result.stderr === NO_ENGINE ? NO_ENGINE : engine.friendlyError(result.stderr);
    throw new Error(JSON.stringify({ message, details: result.stderr.slice(-4000) }));
  }
  const info = { url, ...engine.readProbe(url, result.stdout) };
  probed.set(url, info);
  return info;
});

// A Link list, checked before anything starts, so the page can name the lines that aren't Links.
handle('check-links', (_e, text) => engine.readLinks(text));

// Start at and End at, checked before anything starts. The page asks first, so it can show the message by the box.
handle('check-trim', (_e, start, end) => engine.readTrim(start, end));

// list: 'first' or 'next' for a Link of a Link list. After the first, the songs already saved stay in `saved` for
// Play, and a Link list's songs can't have their names fixed.
const SAVE_FAILED = 'Riplay couldn\u2019t save every song. The disk may be full.';
handle('convert', async (event, { link, format, playlist, even, trim, list }) => {
  const url = engine.checkLink(link);
  const known = probed.get(url) ?? null;
  const adding = list === 'next';
  const many = playlist === true && known?.isPlaylist === true;
  // A Playlist is converted whole, so its songs aren't trimmed.
  const times = many ? { trim: null } : engine.readTrim(trim?.start, trim?.end);
  if (times.error) throw new Error(JSON.stringify({ message: times.error, details: '' }));
  const current = startJob();
  // "Just this song" on a playlist Link converts the one song's own address.
  const source = !many && known?.singleUrl ? known.singleUrl : url;
  if (!adding) saved = [];
  const before = saved.length;
  renamable = false;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-'));
  current.scratch = scratch; // removed at quit too, if Riplay is closed part way through
  const workDir = path.join(scratch, 'out');
  try {
    fs.mkdirSync(outDir, { recursive: true });
    await ready(current);
    const infoFile = path.join(scratch, 'info.json');
    const args = engine.convertArgs({ url: source, format, playlist: many, count: known?.count, workDir, tempDir: path.join(scratch, 'tmp'), infoFile, ffmpeg, deno });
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
    let dir = workDir; // where the finished songs are
    let files = finished.filter((f) => f.isFile() && f.name.toLowerCase().endsWith(`.${format}`)).map((f) => f.name).sort();
    const info = !many && files.length === 1 ? readInfo(infoFile) : null;
    // A trimmed video is one song, so it isn't split into Album chapters.
    const plan = info && !times.entered ? engine.chapterPlan(info) : null;
    if (plan) {
      const split = await splitChapters(current, event, workDir, files[0], plan, format);
      if (split.cancelled) return { cancelled: true };
      ({ dir, files } = split);
    }
    if (times.trim && files.length === 1) {
      const trimmed = await trimSong(current, event, dir, files[0], format, times.trim);
      if (trimmed.cancelled) return { cancelled: true };
      if (trimmed.trimError) return trimmed; // nothing is saved, and the box says what to fix
    }
    if (even === true) {
      const levelled = await levelAll(current, event, dir, files, format);
      if (levelled.cancelled) return { cancelled: true };
    }
    try {
      for (const name of files) saved.push(moveFile(path.join(dir, name), engine.savedName(name)));
    } catch (err) {
      // A full disk part way through: the songs already saved still go into Recent songs.
      await addRecent(saved).catch(() => {});
      // In a Link list the page counts the songs that did reach the folder, and carries on.
      if (list) return { names: saved.slice(before).map((file) => path.basename(file)), failed: { message: SAVE_FAILED, details: String(err.message) } };
      throw err;
    }
    if (saved.length === before) {
      const message = result.stderr === NO_ENGINE ? NO_ENGINE : engine.friendlyError(result.stderr);
      throw Object.assign(new Error(message), { details: result.stderr });
    }
    await addRecent(saved).catch((err) => console.error(`Couldn't save Recent songs: ${err.message}`));
    // Fix the name: only for one song, not a Playlist or Album chapters.
    renamable = !many && !list && saved.length === 1;
    // The boxes start from the song's own tags: yt-dlp fills in the artist from the uploader when the video has none.
    let song = null;
    if (renamable) {
      const read = await run(current, engine.tagArgs(saved[0]), { program: ffmpegProgram(), timeout: 30_000 });
      if (read.cancelled) return { cancelled: true }; // the song is saved, and in Recent songs
      const tags = read.code === 0 ? engine.tagsFrom(read.stdout) : {};
      song = engine.songParts(tags.title ? tags : info, path.basename(saved[0]));
    }
    return { names: saved.slice(before).map((file) => path.basename(file)), song };
  } catch (err) {
    // Electron drops custom properties, so carry details inside the message.
    throw new Error(JSON.stringify({ message: err.message, details: (err.details || err.stack || '').slice(-4000) }));
  } finally {
    fs.rm(scratch, { recursive: true, force: true }, () => {});
  }
});

// What yt-dlp wrote about the video (INFO_TEMPLATE), or null.
function readInfo(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').pop());
  } catch {
    return null;
  }
}

// The bundled ffmpeg, or the one on the PATH while developing.
const ffmpegProgram = () => ffmpeg || (app.isPackaged ? null : 'ffmpeg');

// Album chapters: cut the converted video into one song per Chapter, numbered so they stay in order. The cuts go in
// their own folder, so a Chapter can't overwrite the whole video, and the songs are saved from there. Each cut is
// played through to check it holds the Chapter's sound. If any cut fails, keep the whole video as one song instead.
// Returns { dir, files }: the folder the songs are in, and their names.
async function splitChapters(current, event, workDir, whole, plan, format) {
  event.sender.send('progress', { type: 'splitting', count: plan.songs.length });
  const program = ffmpegProgram();
  const cutDir = path.join(path.dirname(workDir), 'chapters');
  fs.mkdirSync(cutDir);
  const files = [];
  const keepWhole = { dir: workDir, files: [whole] };
  let ok = false;
  try {
    for (const song of plan.songs) {
      const name = `${String(song.track).padStart(5, '0')} ${song.name}.${format}`;
      const file = path.join(cutDir, name);
      const cut = await run(current, engine.cutArgs(path.join(workDir, whole), file, format, song), { program });
      if (cut.cancelled) return { cancelled: true };
      const check = cut.code === 0 ? await run(current, engine.checkArgs(file), { program }) : cut;
      if (check.cancelled) return { cancelled: true };
      if (check.code !== 0 || !engine.longEnough(check.stdout, song.end - song.start)) {
        console.error(`Couldn't split ${whole} at ${name}: ${check.stderr.slice(-500)}`);
        return keepWhole;
      }
      files.push(name);
    }
    ok = true;
    return { dir: cutDir, files };
  } finally {
    // The whole video and the cuts are both in the scratch folder, which the Conversion deletes when it's done.
    if (!ok) fs.rmSync(cutDir, { recursive: true, force: true });
  }
}

// Trim: keep the part of the song from Start at to End at, in place. Played through afterwards, so a Start at
// past the end of the video (which can't be checked until it's downloaded) gets a plain message.
const CANT_TRIM = 'Riplay couldn\u2019t trim the song. Check that Start at is earlier than the end of the video.';
async function trimSong(current, event, dir, name, format, { start, end }) {
  event.sender.send('progress', { type: 'trimming' });
  const program = ffmpegProgram();
  const file = path.join(dir, name);
  const part = `${file}.part`;
  const result = await run(current, engine.trimArgs(file, part, format, { start, end }), { program });
  if (result.cancelled) return { cancelled: true };
  const check = result.code === 0 ? await run(current, engine.checkArgs(part), { program }) : result;
  if (check.cancelled) return { cancelled: true };
  // With no End at the song runs to the end, so any sound will do. With one, it should be End at less Start at long,
  // or, if End at is past the end, as long as the song as downloaded. The downloaded song is only played through to
  // find its real length when the trim comes up short, as that is slow on long videos.
  let ok = check.code === 0 && engine.playedSeconds(check.stdout) > 0;
  // A Start at past the end leaves a part with no sound in it, which ffmpeg can't even open.
  if (!ok || (end != null && !engine.longEnough(check.stdout, end - (start || 0)))) {
    const whole = await run(current, engine.checkArgs(file), { program });
    if (whole.cancelled) return { cancelled: true };
    const real = whole.code === 0 ? engine.playedSeconds(whole.stdout) : 0;
    // Sites can give the wrong length, so a Start at past the end is only refused once the song is here.
    if (real > 0 && start >= real) return { trimError: `That video is only ${engine.clock(real)} long, so Start at has to be earlier than that.`, field: 'start' };
    const length = Math.min(end ?? real, real) - (start || 0);
    ok = ok && real > 0 && length > 0 && engine.longEnough(check.stdout, length);
  }
  if (!ok) {
    throw Object.assign(new Error(CANT_TRIM), { details: result.stderr.slice(-2000) });
  }
  fs.renameSync(part, file);
  return {};
}

// Even volume: level each finished song in place. A song ffmpeg can't level is kept as it was.
async function levelAll(current, event, workDir, files, format) {
  for (const [i, name] of files.entries()) {
    event.sender.send('progress', { type: 'levelling', index: i + 1, count: files.length });
    const file = path.join(workDir, name);
    const part = `${file}.part`;
    const result = await run(current, engine.levelArgs(file, part, format), { program: ffmpegProgram() });
    if (result.cancelled) return { cancelled: true };
    if (result.code === 0) fs.renameSync(part, file);
    else console.error(`Couldn't level ${name}: ${result.stderr.slice(-500)}`);
  }
  return {};
}

// ---- Recent songs ----
// recent.json in user data holds paths and times only. The page asks by index for a song from the list
// it was last given, the same as for `saved`.
let recentShown = [];
const recentFile = () => path.join(app.getPath('userData'), 'recent.json');

// Only songs in Riplay's own formats are handed to the shell, so a changed list or a swapped file can't
// make Riplay run a program.
const isSong = (file) => engine.FORMATS.includes(path.extname(file).slice(1).toLowerCase());

// The song's real path if `file` is a song saved straight into the Riplay folder, otherwise null, so a
// changed recent.json or a swapped file can't make Riplay open anything else. Paths elsewhere are refused
// before touching the disk, and so are links (Riplay never saves one). Asynchronous, so a Music folder on a
// network share that's gone offline can't freeze the window.
async function inRiplayFolder(file) {
  if (path.dirname(file) !== outDir || !isSong(file)) return null;
  try {
    if (!(await fs.promises.lstat(file)).isFile()) return null;
    const real = await fs.promises.realpath(file);
    if (!isSong(real) || path.dirname(real) !== (await fs.promises.realpath(outDir))) return null;
    return (await fs.promises.stat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

/** The files from `files` that are still songs in the Riplay folder, checked together. */
async function stillThere(files) {
  const checked = await Promise.all(files.map(inRiplayFolder));
  return new Set(files.filter((_file, i) => checked[i]));
}

// The real path to hand to the shell, for the done screen and Recent songs. On a Mac, only if nobody else
// can change the Riplay folder, so the song can't be swapped for something else before the shell opens it.
async function songToOpen(file) {
  const real = file && (await inRiplayFolder(file));
  if (!real || (isMac && !(await oursAll(path.dirname(real), 'isDirectory')))) return null;
  return real;
}

// Unreadable, damaged or (on a Mac) changeable by someone else: no list, and the next save starts a new one.
async function readRecent() {
  const file = recentFile();
  try {
    if (isMac && !((await oursAll(app.getPath('userData'), 'isDirectory')) && (await oursAll(file, 'isFile')))) return [];
    return recent.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
}

async function addRecent(files) {
  const old = await readRecent();
  const keep = await stillThere([...files, ...old.map((item) => item.file)]);
  await writeRecent(recent.add(old, files, Date.now(), (file) => keep.has(file)));
}

async function writeRecent(list) {
  if (isMac && !(await oursAll(app.getPath('userData'), 'isDirectory'))) return;
  const file = recentFile();
  fs.rmSync(`${file}.tmp`, { force: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(list), { flag: 'wx', mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file); // atomic, so a crash can't leave a half-written list
}

handle('recent', async () => {
  const list = await readRecent();
  const keep = await stillThere(list.map((item) => item.file));
  recentShown = recent.shown(list, (file) => keep.has(file));
  return recentShown.map((file) => path.basename(file));
});
const recentSong = (index) => songToOpen(recentShown[Number.isInteger(index) ? index : -1]);
handle('play-recent', async (_e, index) => {
  const file = await recentSong(index);
  if (!file) return CANT_OPEN;
  return (await shell.openPath(file)) && CANT_OPEN;
});
handle('show-recent', async (_e, index) => {
  const file = await recentSong(index);
  if (!file) return CANT_OPEN;
  shell.showItemInFolder(file);
  return '';
});

// Copy with no-replace rather than rename: rename overwrites on Windows and fails across drives.
// If a file with that name appears in the meantime, try the next free name.
function moveFile(from, name) {
  const taken = new Set(); // a name can be taken without existsSync seeing it, by a broken shortcut say
  for (;;) {
    const target = path.join(outDir, engine.freeName(name, (n) => taken.has(n) || fs.existsSync(path.join(outDir, n))));
    try {
      fs.copyFileSync(from, target, fs.constants.COPYFILE_EXCL);
      fs.rmSync(from);
      return target;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      taken.add(path.basename(target));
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
const SYSTEM = isWindows ? 'Windows' : 'Your Mac';
const CANT_OPEN = `${SYSTEM} couldn\u2019t open that file. It may have been moved or deleted.`;
handle('play', async (_e, index) => {
  const file = await songToOpen(savedFile(index));
  if (!file) return CANT_OPEN;
  return (await shell.openPath(file)) && CANT_OPEN;
});
handle('show-file', async (_e, index) => {
  const file = await songToOpen(savedFile(index));
  if (!file) return CANT_OPEN;
  shell.showItemInFolder(file);
  return '';
});

// Fix the name: rewrite the artist and title tags without re-encoding, then save the song under its new name and
// delete the old file. If anything fails, the old file stays as it was. Returns { name } or { error }.
const CANT_RENAME = 'Riplay couldn\u2019t change the name. The song is still saved under its old name.';
let renaming = null; // { cancelled, child } while a name is being saved, so closing Riplay stops its ffmpeg
// Riplay's own folder for a copy being saved, beside the songs so it can take a song's place in one step. Nothing
// else goes in it, and Riplay never saves a song inside it.
const stagingDir = () => path.join(outDir, '.riplay-staging');
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
// Puts a copy of `from` at `to`, never replacing a file there, even one made a moment ago.
function addNew(from, to) {
  try {
    fs.linkSync(from, to);
  } catch (err) {
    if (err.code === 'EEXIST') throw err;
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL); // a drive without hard links
  }
}
handle('rename', async (_e, index, name) => {
  if (!renamable || index !== 0 || renaming) return { error: CANT_RENAME };
  const tags = { artist: engine.cleanTag(name?.artist), title: engine.cleanTag(name?.title) };
  const stem = engine.songName(tags.artist, tags.title);
  if (!stem) return { error: 'Type the song\u2019s title first.' };
  renaming = { cancelled: false };
  const list = saved; // a new Conversion replaces `saved`, and this rename must not touch it
  const old = list[0];
  let part;
  try {
    const real = await songToOpen(old);
    if (!real) return { error: CANT_RENAME };
    const format = path.extname(real).slice(1).toLowerCase();
    // Written beside the song, so it can take the song's place in one step.
    fs.mkdirSync(stagingDir(), { recursive: true });
    part = path.join(stagingDir(), `${crypto.randomUUID()}.${format}`);
    const before = fs.statSync(real);
    const result = await run(renaming, engine.cutArgs(real, part, format, { tags }), { program: ffmpegProgram(), timeout: 120_000 });
    if (result.cancelled) return { error: CANT_RENAME };
    if (result.code !== 0) {
      console.error(`Couldn't rename ${path.basename(old)}: ${result.stderr.slice(-500)}`);
      return { error: CANT_RENAME };
    }
    // The song must still be the one ffmpeg read: not moved away, with something else put in its place.
    if (!sameFile(fs.statSync(real), before)) return { error: CANT_RENAME };
    const current = path.basename(real);
    // A name is the song's own only if it is the song's own entry in other capitals, on a drive that ignores them.
    // A link to the song under another name is a separate entry, so that name is taken.
    const isCurrent = (n) => {
      if (n === current) return true;
      if (n.toLowerCase() !== current.toLowerCase() || before.nlink !== 1) return false;
      try { return sameFile(fs.lstatSync(path.join(outDir, n)), before); } catch { return false; }
    };
    const taken = new Set();
    let target;
    for (;;) {
      const free = engine.freeName(`${stem}.${format}`, (n) => !isCurrent(n) && (taken.has(n) || fs.existsSync(path.join(outDir, n))));
      if (isCurrent(free)) {
        fs.renameSync(part, real); // replaces the old song in one step
        part = null;
        target = path.join(outDir, current); // through the Riplay folder, as `saved` and Recent songs keep it
        if (free !== current) {
          // Only the capitals changed. If this fails the song is still saved, with its new tags, under its old name.
          try { fs.renameSync(real, path.join(outDir, free)); target = path.join(outDir, free); } catch (err) { console.error(`Couldn't change capitals: ${err.message}`); }
        }
        break;
      }
      try {
        addNew(part, path.join(outDir, free));
        target = path.join(outDir, free);
        break;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        taken.add(free);
      }
    }
    if (part) {
      try {
        fs.rmSync(real);
      } catch (err) {
        fs.rmSync(target, { force: true });
        throw err;
      }
    }
    if (saved === list) saved[0] = target;
    // If this fails the song is renamed but Recent songs still has the old name, which it hides as it's gone.
    const real2 = fs.realpathSync.native(target);
    const same = (file) => { try { return fs.realpathSync.native(file) === real2; } catch { return file === target; } };
    await readRecent().then((items) => writeRecent(recent.rename(items, old, target, same)))
      .catch((err) => console.error(`Couldn't save Recent songs: ${err.message}`));
    return { name: path.basename(target) };
  } catch (err) {
    console.error(`Couldn't rename ${path.basename(old)}: ${err.message}`);
    return { error: CANT_RENAME };
  } finally {
    renaming = null;
    if (part) fs.rmSync(part, { force: true });
    try { fs.rmdirSync(stagingDir()); } catch {} // only if it is empty
  }
});
handle('open-folder', async () => {
  const problem = `${SYSTEM} couldn\u2019t open the Riplay folder.`;
  try { fs.mkdirSync(outDir, { recursive: true }); } catch { return problem; }
  return (await shell.openPath(outDir)) && problem;
});
// Electron 45 made clipboard reads async.
// Never cut short: a cut link can still look like a link. Anything this long is no list of Links, so it's left out.
const CLIPBOARD_MAX = 1_000_000;
handle('read-clipboard', async () => {
  const text = String(await clipboard.readText());
  return text.length > CLIPBOARD_MAX ? '' : text;
});
handle('copy', (_e, text) => clipboard.writeText(String(text).slice(0, CLIPBOARD_MAX)));

app.whenReady().then(async () => {
  // A copy left by saving a name when Riplay was closed part way through.
  fs.rm(stagingDir(), { recursive: true, force: true }, () => {});
  if (await macInstallWait) {
    app.relaunch(); // process.execPath now leads to the updated app
    return app.exit(0);
  }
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

  if ((isWindows || isMac) && app.isPackaged && !process.env.RIPLAY_NO_UPDATE) selfUpdate().catch(logUpdate);
});

// Kept small and local so Ben can ask for it when an update doesn't arrive.
// On Mac it only writes there once selfUpdate has checked user data (an unsafe folder gets stderr instead), and
// never through a symlink.
let userDataChecked = !isMac;
// Returns an open descriptor for update.log, or null. Never follows a symlink, never blocks on a FIFO, and refuses
// anything but a regular file.
function openLog() {
  if (!userDataChecked) return null;
  let fd = null;
  try {
    const file = path.join(app.getPath('userData'), 'update.log');
    if (fs.existsSync(file) && fs.lstatSync(file).size > 100_000) fs.rmSync(file);
    const { O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
    fd = fs.openSync(file, O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o600);
    if (fs.fstatSync(fd).isFile()) return fd;
  } catch { /* logging must never break the app */ }
  if (fd !== null) fs.closeSync(fd);
  return null;
}
function logUpdate(e) {
  const line = `${new Date().toISOString()} ${e?.stack || e}\n`;
  const fd = openLog();
  if (fd === null) return console.error(line);
  try { fs.writeSync(fd, line); } catch { /* logging must never break the app */ } finally { fs.closeSync(fd); }
}

// Silent self-update from GitHub Releases, installed when Riplay closes (ADRs 0004, 0005 and 0006).
// Only a release signed with the Release key, first seen here 3+ days ago, whose download matches the signed hash.
// Riplay downloads and installs it itself, so nothing unsigned decides what runs.
let verifiedInstaller = null; // Windows: the checked installer
let stagedApp = null; // Mac: { app, cdhash, installed, installedId, dir } once the unpacked update has passed its checks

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
  const platform = isWindows ? 'win' : 'mac';
  const { manifest } = trust.PLATFORMS[platform];
  let dir = path.join(app.getPath('userData'), 'update');
  // Mac: an update that can't be installed isn't worth downloading. Nothing is deleted until the update folder
  // and every folder above it pass oursAll. Each attempt gets its own folder inside it, and an earlier attempt's
  // folder stays until its install helper has finished.
  const installed = isMac ? path.resolve(process.execPath, '..', '..', '..') : null;
  let installedId = null;
  if (isMac) {
    if (!(await oursAll(app.getPath('userData'), 'isDirectory'))) return console.error(`Refusing to update from ${app.getPath('userData')}`);
    userDataChecked = true;
    try { fs.mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (!(await oursAll(dir, 'isDirectory'))) throw new Error(`Refusing to stage updates in ${dir}`);
    macUpdate.removeFinished(dir);
    const problem = macUpdate.cantReplace(installed, dir);
    if (problem) throw new Error(problem);
    installedId = macUpdate.appId(installed); // the swap only replaces this exact folder
  }
  const get = (url) => download(url, { max: 1_000_000, timeoutMs: 30_000 }); // metadata is a few KB
  const feed = rehearsal?.feed || 'https://api.github.com/repos/bentownsend0/riplay/releases/latest';
  const release = JSON.parse(await get(feed));
  const asset = (name) => release.assets?.find((a) => a.name === name)?.browser_download_url;
  if (!asset(manifest) || !asset(`${manifest}.sig`)) return;
  const [yml, sig] = await Promise.all([get(asset(manifest)), get(asset(`${manifest}.sig`))]);
  const seenFile = path.join(app.getPath('userData'), 'update-seen.json');
  let seen = null;
  // Mac: a first-seen record anyone else could have changed starts the wait again.
  try { if (!isMac || (await oursAll(seenFile, 'isFile'))) seen = JSON.parse(fs.readFileSync(seenFile, 'utf8')); } catch { /* first check */ }
  const picked = trust.pickUpdate({
    yml, sig, current: app.getVersion(), seen, platform, publicKey: rehearsal?.publicKey, waitMs: rehearsal?.waitMs,
  });
  if (picked.seen !== seen) {
    fs.rmSync(`${seenFile}.tmp`, { force: true });
    fs.writeFileSync(`${seenFile}.tmp`, JSON.stringify(picked.seen), { flag: 'wx', mode: 0o600 });
    fs.renameSync(`${seenFile}.tmp`, seenFile); // atomic, so a crash can't leave a half-written record
  }
  const update = picked.update;
  if (!update || !asset(update.path)) return;
  if (isWindows) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
  } else {
    dir = fs.mkdtempSync(path.join(dir, 'attempt-')); // created 0700, never an existing path
  }
  const file = await download(asset(update.path), { max: 500_000_000, timeoutMs: 30 * 60_000, file: path.join(dir, update.path) });
  if ((await trust.fileSha512(file)) !== update.sha512) return logUpdate(`Downloaded ${update.path} does not match the signed sha512`);
  if (isWindows) verifiedInstaller = file;
  else stagedApp = { ...(await macUpdate.stage(file, dir, update.version)), installed, installedId, dir };
  logUpdate(`Riplay ${update.version} is ready and installs when Riplay closes`);
}

// Mac: at quit (close button or Cmd+Q), a detached helper waits for Riplay to exit, re-checks the staged app and
// swaps it in. It logs to update.log if anything fails.
let installStarted = false;
function startMacInstall() {
  if (installStarted || !stagedApp) return;
  installStarted = true;
  try {
    const { app: staged, cdhash, installed, installedId, dir } = stagedApp;
    // The swap helper comes from the staged app, which the helper re-checks before running it, not from the
    // installed app's folder.
    const swap = path.join(staged, 'Contents', 'Resources', 'helper', 'riplay-swap');
    const mark = path.join(dir, macUpdate.INSTALLING);
    // Marked before the helper starts (and not started if the mark can't be written), while Riplay still holds the
    // single-instance lock. A new launch neither deletes a marked folder nor opens a window until the mark is gone.
    fs.writeFileSync(mark, '', { flag: 'wx', mode: 0o600 });
    const log = openLog();
    const child = spawn('/bin/sh', macUpdate.installArgs({ pid: process.pid, staged, installed, id: installedId, cdhash, swap, dir }), { detached: true, stdio: ['ignore', 'ignore', log ?? 'ignore'] });
    child.once('error', (e) => { fs.rmSync(mark, { force: true }); logUpdate(e); });
    child.unref();
    if (log !== null) fs.closeSync(log);
  } catch (e) {
    logUpdate(e);
  }
}
app.on('before-quit', () => { if (isMac) startMacInstall(); });

// Runs once. Windows, with a verified installer: start it (silent, per-user, no elevation) and quit so it can
// replace Riplay. Mac: app.quit() fires before-quit, which starts the install.
let quitting = false;
function quit() {
  if (quitting) return;
  quitting = true;
  if (!verifiedInstaller) return app.quit();
  const child = spawn(verifiedInstaller, ['--updated', '/S'], { detached: true, stdio: 'ignore' });
  child.once('spawn', () => { child.unref(); app.quit(); });
  child.once('error', (e) => { logUpdate(e); app.quit(); }); // retried after the next launch's check
}

// Cmd+Q skips window-all-closed, so stop yt-dlp and ffmpeg here too.
app.on('will-quit', () => {
  for (const child of [job?.child, renaming?.child, updater].filter(running)) kill(child);
  for (const pgid of groups) { try { process.kill(-pgid, 'SIGTERM'); } catch { /* already gone */ } }
  // The downloaded video and any part-made song. Closing the window waits for ffmpeg first, so Windows lets go of them.
  if (job?.scratch) { try { fs.rmSync(job.scratch, { recursive: true, force: true }); } catch { /* the next Conversion has its own */ } }
});

// Closing mid-Conversion: stop yt-dlp and ffmpeg first, so nothing is left running or holding the Engine files.
app.on('window-all-closed', () => {
  const children = [job?.child, renaming?.child, updater].filter(running);
  if (children.length === 0) return quit();
  if (job) job.cancelled = true;
  if (renaming) renaming.cancelled = true;
  let left = children.length;
  for (const child of children) {
    child.once('close', () => { if (--left === 0) quit(); });
    kill(child);
  }
  setTimeout(quit, 5_000);
});
