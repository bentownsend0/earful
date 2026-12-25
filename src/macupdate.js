// The Mac half of self-update (ADR 0006), without Electron so it can be tested on a fake bundle.
// selfUpdate in main.js has already checked the zip against the signed latest-mac.yml. Here it is unpacked and
// checked, and at quit a detached helper re-checks it and swaps it with the installed app.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const BUNDLE_ID = 'com.bentownsend.riplay';
// Written into an attempt's folder just before its install helper starts. The helper deletes the whole folder when
// it finishes or fails. It waits at most a minute for Riplay to quit, so a mark older than INSTALL_MS is abandoned.
const INSTALLING = 'installing';
const INSTALL_MS = 10 * 60_000;

const marked = (entry, now) => {
  try {
    const st = fs.lstatSync(path.join(entry, INSTALLING));
    return st.isFile() && st.uid === process.getuid() && now - st.mtimeMs < INSTALL_MS;
  } catch {
    return false;
  }
};

// True while an attempt in the update folder is being installed.
function installing(root, now = Date.now()) {
  try {
    return fs.readdirSync(root).some((name) => marked(path.join(root, name), now));
  } catch {
    return false;
  }
}

// Removes earlier attempts in the update folder (already checked by oursAll), except one still being installed.
// rmSync removes a symlink itself, never what it points to.
function removeFinished(root, now = Date.now()) {
  for (const name of fs.readdirSync(root)) {
    const entry = path.join(root, name);
    if (!marked(entry, now)) fs.rmSync(entry, { recursive: true, force: true });
  }
}

const exec = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 120_000 }, (e, stdout, stderr) => (e ? reject(new Error(`${path.basename(file)}: ${stderr || e.message}`)) : resolve({ stdout, stderr })));
});

const plistValue = async (app, key) => (await exec('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')])).stdout.trim();

// The signature seals every file in the bundle; --strict also refuses symlinks that lead out of it.
// The CDHash names those exact bytes, so the helper can check at quit that nothing changed since.
async function verifyBundle(app) {
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const { stderr } = await exec('/usr/bin/codesign', ['-dvvv', app]);
  const cdhash = /^CDHash=([0-9a-f]{40})$/m.exec(stderr)?.[1];
  if (!cdhash) throw new Error(`No CDHash for ${app}`);
  return cdhash;
}

// Unpacks the zip into dir/unpacked. It must hold exactly one Riplay.app, of this version and bundle ID, that
// passes codesign. Returns its path and CDHash.
async function stage(zip, dir, version) {
  const out = path.join(dir, 'unpacked');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { mode: 0o700 });
  await exec('/usr/bin/ditto', ['-x', '-k', zip, out]);
  const entries = fs.readdirSync(out);
  const app = path.join(out, 'Riplay.app');
  if (entries.length !== 1 || entries[0] !== 'Riplay.app' || !fs.lstatSync(app).isDirectory()) {
    throw new Error(`The update zip should hold only Riplay.app, not: ${entries.join(', ')}`);
  }
  const got = await plistValue(app, 'CFBundleShortVersionString');
  if (got !== version) throw new Error(`The update is version ${got}, not ${version}`);
  if ((await plistValue(app, 'CFBundleIdentifier')) !== BUNDLE_ID) throw new Error('The update is not Riplay');
  return { app, cdhash: await verifyBundle(app) };
}

// The installed bundle from the running executable (Riplay.app/Contents/MacOS/Riplay). Returns why it can't be
// replaced, or null. Staging must be on the same volume, so the swap is a rename.
function cantReplace(installed, dir) {
  if (path.extname(installed) !== '.app' || installed.includes('/AppTranslocation/')) {
    return `Riplay is not running from an app in a folder (${installed}). Move it to Applications.`;
  }
  try {
    fs.accessSync(installed, fs.constants.W_OK);
    fs.accessSync(path.dirname(installed), fs.constants.W_OK);
  } catch {
    return `This account can't replace ${installed}`;
  }
  if (fs.statSync(installed).dev !== fs.statSync(dir).dev) return `${installed} is on a different disk from ${dir}`;
  return null;
}

// Runs detached at quit: waits for Riplay to exit, re-checks the staged bundle, swaps it in one atomic step,
// then deletes the old app (now at the staged path). On any failure the installed app is left alone.
const SCRIPT = `set -u
pid=$1 staged=$2 installed=$3 id=$4 cdhash=$5 swap=$6 dir=$7
case $dir in */update/attempt-*) ;; *) exit 2 ;; esac
fail() { printf '%s Mac update not installed: %s\\n' "$(/bin/date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >&2; /bin/rm -rf "$dir"; exit 1; }
n=0
while /bin/kill -0 "$pid" 2>/dev/null; do
  n=$((n + 1)); [ "$n" -le 600 ] || fail "Riplay did not quit within a minute"
  /bin/sleep 0.1
done
/usr/bin/codesign --verify --deep --strict "$staged" 2>/dev/null || fail "the staged app no longer passes codesign"
got=$(/usr/bin/codesign -dvvv "$staged" 2>&1 | /usr/bin/sed -n 's/^CDHash=//p')
[ "$got" = "$cdhash" ] || fail "the staged app changed after it was checked"
"$swap" "$staged" "$installed" "$id" || fail "could not swap it with $installed"
/bin/rm -rf "$dir"
`;

// spawn('/bin/sh', installArgs(...), { detached: true }), with stderr going to update.log. The script lives in
// Riplay's sealed asar, not on disk. `id` is the installed app's "<dev>:<inode>" from when Riplay started.
// The swap helper comes from the new version, so its arguments must stay the same in every release.
const installArgs = ({ pid, staged, installed, id, cdhash, swap, dir }) => ['-c', SCRIPT, 'riplay-update', String(pid), staged, installed, id, cdhash, swap, dir];

const appId = (installed) => {
  const st = fs.lstatSync(installed);
  return `${st.dev}:${st.ino}`;
};

module.exports = { BUNDLE_ID, INSTALLING, INSTALL_MS, verifyBundle, stage, cantReplace, installArgs, appId, installing, removeFinished };
