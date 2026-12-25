// Mac self-update on a fake, ad-hoc signed Riplay.app in a temp folder (ADR 0006). Mac only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const m = require('../src/macupdate');

const mac = process.platform === 'darwin';
const opts = { skip: !mac && 'Mac only' };
const root = mac ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-mac-'))) : '';
const run = (file, args) => execFileSync(file, args, { stdio: 'pipe' });
let swap;
let exe;

if (mac) {
  swap = path.join(root, 'riplay-swap');
  run('cc', ['-O2', '-o', swap, path.join(__dirname, '..', 'tools', 'riplay-swap.c')]);
  exe = path.join(root, 'main');
  fs.writeFileSync(`${exe}.c`, 'int main(void) { return 0; }\n');
  run('cc', ['-o', exe, `${exe}.c`]);
}

// Builds dir/Riplay.app, signed, and returns its path.
function bundle(dir, { version = '0.2.0', id = m.BUNDLE_ID, sign = true } = {}) {
  const app = path.join(dir, 'Riplay.app');
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(app, 'Contents', 'Resources'));
  fs.copyFileSync(exe, path.join(app, 'Contents', 'MacOS', 'Riplay'));
  fs.writeFileSync(path.join(app, 'Contents', 'Resources', 'app.txt'), `Riplay ${version}`);
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Riplay</string>
<key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>
`);
  if (sign) run('/usr/bin/codesign', ['--force', '--sign', '-', app]);
  return app;
}

let n = 0;
const attempt = (dir) => path.join(dir, 'update', 'attempt-1');
const fresh = () => {
  const dir = path.join(root, `case-${++n}`);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(attempt(dir), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Applications'));
  return dir;
};
// Zips one bundle as electron-builder does, or (with a folder and keepParent false) everything in that folder.
const zip = (dir, src, keepParent = true) => {
  const file = path.join(dir, 'update', 'Riplay.zip');
  run('/usr/bin/ditto', ['-c', '-k', ...(keepParent ? ['--keepParent'] : []), src, file]);
  return file;
};
const versionOf = (app) => fs.readFileSync(path.join(app, 'Contents', 'Resources', 'app.txt'), 'utf8');

test('stage unpacks a signed Riplay.app of the right version and records its CDHash', opts, async () => {
  const dir = fresh();
  const src = bundle(path.join(dir, 'src'));
  const staged = await m.stage(zip(dir, src), attempt(dir), '0.2.0');
  assert.equal(staged.app, path.join(attempt(dir), 'unpacked', 'Riplay.app'));
  assert.equal(staged.cdhash, await m.verifyBundle(src));
});

test('stage refuses the wrong version or app, extra items, unsigned or tampered bundles', opts, async () => {
  const cases = [
    [{ version: '0.3.0' }, /version 0.3.0, not 0.2.0/],
    [{ id: 'com.example.other' }, /not Riplay/],
    [{ sign: false }, /codesign/],
  ];
  for (const [over, error] of cases) {
    const dir = fresh();
    await assert.rejects(m.stage(zip(dir, bundle(path.join(dir, 'src'), over)), attempt(dir), '0.2.0'), error);
  }
  let dir = fresh();
  bundle(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'extra.txt'), 'x');
  await assert.rejects(m.stage(zip(dir, path.join(dir, 'src'), false), attempt(dir), '0.2.0'), /only Riplay.app/);
  dir = fresh();
  const src = bundle(path.join(dir, 'src'));
  fs.appendFileSync(path.join(src, 'Contents', 'Resources', 'app.txt'), ' changed after signing');
  await assert.rejects(m.stage(zip(dir, src), attempt(dir), '0.2.0'), /codesign/);
});

// Starts the quit-time helper for a Riplay "process" (a sleep) and waits for the helper to finish.
async function install(dir, staged, over = {}) {
  const fakeRiplay = spawn('/bin/sleep', ['0.5']);
  const installed = path.join(dir, 'Applications', 'Riplay.app');
  const log = path.join(dir, 'update.log');
  const id = fs.existsSync(installed) ? m.appId(installed) : '0:0';
  const args = m.installArgs({ pid: fakeRiplay.pid, staged: staged.app, installed, id, cdhash: staged.cdhash, swap, dir: attempt(dir), ...over });
  const started = Date.now();
  const fd = fs.openSync(log, 'a');
  const helper = spawn('/bin/sh', args, { stdio: ['ignore', 'ignore', fd] });
  fs.closeSync(fd);
  over.during?.();
  const code = await new Promise((resolve) => helper.on('close', resolve));
  return { code, installed, log: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', waited: Date.now() - started, exited: fakeRiplay.exitCode !== null };
}

async function staged020(dir) {
  bundle(path.join(dir, 'Applications'), { version: '0.1.0' });
  return m.stage(zip(dir, bundle(path.join(dir, 'src'))), attempt(dir), '0.2.0');
}

test('at quit the helper waits for Riplay to exit, swaps in the update and removes the old app', opts, async () => {
  const dir = fresh();
  const r = await install(dir, await staged020(dir));
  assert.equal(r.code, 0, r.log);
  assert.ok(r.exited && r.waited >= 400, 'swapped before Riplay exited');
  assert.equal(versionOf(r.installed), 'Riplay 0.2.0');
  await m.verifyBundle(r.installed);
  assert.equal(fs.existsSync(attempt(dir)), false);
  assert.equal(r.log, '');
});

test('the helper re-checks at quit and refuses a staged app that changed', opts, async () => {
  let dir = fresh();
  let staged = await staged020(dir);
  fs.appendFileSync(path.join(staged.app, 'Contents', 'Resources', 'app.txt'), ' changed after staging');
  let r = await install(dir, staged);
  assert.equal(r.code, 1);
  assert.match(r.log, /no longer passes codesign/);
  assert.equal(versionOf(r.installed), 'Riplay 0.1.0');
  assert.equal(fs.existsSync(attempt(dir)), false);

  // Re-signed after a change: codesign passes, but it's not the bundle that was checked.
  dir = fresh();
  staged = await staged020(dir);
  fs.appendFileSync(path.join(staged.app, 'Contents', 'Resources', 'app.txt'), ' changed');
  run('/usr/bin/codesign', ['--force', '--sign', '-', staged.app]);
  r = await install(dir, staged);
  assert.equal(r.code, 1);
  assert.match(r.log, /changed after it was checked/);
  assert.equal(versionOf(r.installed), 'Riplay 0.1.0');
});

test('a failed swap leaves the installed app alone and is logged', opts, async () => {
  const dir = fresh();
  const staged = await staged020(dir);
  const r = await install(dir, staged, { installed: path.join(dir, 'Applications', 'Missing.app') });
  assert.equal(r.code, 1);
  assert.match(r.log, /could not swap/);
  assert.equal(versionOf(path.join(dir, 'Applications', 'Riplay.app')), 'Riplay 0.1.0');
  // The installed path now leads to a different app: refused, and that app is left alone.
  const dir2 = fresh();
  const staged2 = await staged020(dir2);
  const apps = path.join(dir2, 'Applications');
  const r2 = await install(dir2, staged2, {
    during: () => {
      fs.renameSync(path.join(apps, 'Riplay.app'), path.join(apps, 'Moved.app'));
      bundle(apps, { version: '0.0.9' });
    },
  });
  assert.equal(r2.code, 1);
  assert.match(r2.log, /not the app Riplay ran from/);
  assert.equal(versionOf(path.join(apps, 'Riplay.app')), 'Riplay 0.0.9');
  // The helper only ever deletes an attempt folder inside a folder named update.
  assert.equal((await install(fresh(), staged, { dir: root })).code, 2);
  assert.ok(fs.existsSync(root));
});

test('cantReplace refuses non-bundles, read-only folders and other disks', opts, () => {
  const dir = fresh();
  const app = bundle(path.join(dir, 'Applications'), { sign: false });
  const update = attempt(dir);
  assert.equal(m.cantReplace(app, update), null);
  assert.match(m.cantReplace(path.join(dir, 'Applications'), update), /not running from an app/);
  assert.match(m.cantReplace('/private/var/folders/x/AppTranslocation/y/d/Riplay.app', update), /not running from an app/);
  assert.match(m.cantReplace(app, '/dev'), /different disk/);
  fs.chmodSync(path.join(dir, 'Applications'), 0o555);
  try {
    assert.match(m.cantReplace(app, update), /can't replace/);
  } finally {
    fs.chmodSync(path.join(dir, 'Applications'), 0o755);
  }
});

test('removeFinished keeps an attempt that is being installed and removes the rest', opts, () => {
  const root = path.join(fresh(), 'update');
  const live = path.join(root, 'attempt-live');
  const stale = path.join(root, 'attempt-stale');
  const done = path.join(root, 'attempt-done');
  const outside = path.join(root, '..', 'outside');
  for (const d of [live, stale, done, outside]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(live, m.INSTALLING), '');
  fs.writeFileSync(path.join(stale, m.INSTALLING), '');
  const old = new Date(Date.now() - m.INSTALL_MS - 1000);
  fs.utimesSync(path.join(stale, m.INSTALLING), old, old);
  fs.symlinkSync(outside, path.join(root, 'link'));
  fs.writeFileSync(path.join(root, 'Riplay.zip'), 'old');
  assert.equal(m.installing(root), true);
  m.removeFinished(root);
  assert.deepEqual(fs.readdirSync(root), ['attempt-live']);
  assert.ok(fs.existsSync(outside), 'followed a symlink');
  fs.rmSync(live, { recursive: true });
  assert.equal(m.installing(root), false);
});

test.after(() => { if (mac) fs.rmSync(root, { recursive: true, force: true }); });
