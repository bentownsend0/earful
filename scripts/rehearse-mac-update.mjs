// Rehearses the Mac self-update before a public Mac release (ADR 0006, ticket 12). Builds three local test
// versions with a test key, a local feed and no wait, installs the first in ~/Applications/Riplay Rehearsal,
// then has it update twice from launches through Launch Services (as from Finder): once after Cmd+Q, once after
// the red close button. Needs Accessibility access for the terminal to click the close button.
// Usage: npm run rehearse-mac-update [-- --skip-build]
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const out = path.join(root, 'dist-rehearsal');
const PORT = 47613;
const VERSIONS = ['0.90.0', '0.90.1', '0.90.2'];
const home = os.homedir();
const installDir = path.join(home, 'Applications', 'Riplay Rehearsal');
const installed = path.join(installDir, 'Riplay.app');
const userData = path.join(home, 'Library', 'Application Support', 'Riplay');
const log = path.join(userData, 'update.log');
const sh = (file, args, opts = {}) => execFileSync(file, args, { encoding: 'utf8', ...opts });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const running = () => { try { sh('/usr/bin/pgrep', ['-f', `${installed}/Contents/MacOS/Riplay`]); return true; } catch { return false; } };
const version = () => sh('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(installed, 'Contents', 'Info.plist')]).trim();
const step = (text) => console.log(`\n== ${text}`);

try { sh('/usr/bin/pgrep', ['-x', 'Riplay']); throw new Error('Quit every copy of Riplay first: they share settings with the rehearsal.'); } catch (e) { if (e.message.startsWith('Quit')) throw e; }

// A throwaway key, kept with the builds so --skip-build still matches.
fs.mkdirSync(out, { recursive: true });
const keyFile = path.join(out, 'test-key.pem');
if (!fs.existsSync(keyFile)) {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
}
const privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile));
const publicKey = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });

if (!process.argv.includes('--skip-build')) {
  sh('node', [path.join(root, 'scripts', 'fetch-engine.mjs'), '--platform', 'mac'], { stdio: 'inherit' });
  sh('node', [path.join(root, 'scripts', 'build-swap.mjs')], { stdio: 'inherit' });
  const base = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).build;
  for (const v of VERSIONS) {
    step(`Building test version ${v}`);
    const config = path.join(out, `config-${v}.json`);
    fs.writeFileSync(config, JSON.stringify({
      ...base,
      directories: { ...base.directories, output: path.join(out, v) },
      extraMetadata: { version: v, riplayRehearsal: { feed: `http://127.0.0.1:${PORT}/release.json`, publicKey, waitMs: 0 } },
    }));
    sh(path.join(root, 'node_modules', '.bin', 'electron-builder'), ['--mac', '--publish', 'never', '--config', config],
      { cwd: root, stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } });
  }
}

// The local feed: a GitHub-like release listing the signed latest-mac.yml of `offered`.
let offered = null;
const server = http.createServer((req, res) => {
  const dir = path.join(out, offered);
  const names = ['latest-mac.yml', 'latest-mac.yml.sig', `Riplay-${offered}-arm64-mac.zip`];
  if (req.url === '/release.json') {
    return res.end(JSON.stringify({ assets: names.map((name) => ({ name, browser_download_url: `http://127.0.0.1:${PORT}/${name}` })) }));
  }
  const name = names.find((n) => req.url === `/${n}`);
  if (!name) { res.statusCode = 404; return res.end(); }
  fs.createReadStream(path.join(dir, name)).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

function offer(v) {
  offered = v;
  const yml = fs.readFileSync(path.join(out, v, 'latest-mac.yml'));
  fs.writeFileSync(path.join(out, v, 'latest-mac.yml.sig'), crypto.sign(null, yml, privateKey).toString('base64'));
}

async function waitFor(what, test, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) if (test()) return;
  throw new Error(`Timed out waiting for ${what}. update.log:\n${fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '(none)'}`);
}

const QUITS = {
  'Cmd+Q': () => sh('/usr/bin/osascript', ['-e', 'tell application id "com.bentownsend.riplay" to quit']),
  'the close button': () => sh('/usr/bin/osascript', ['-e', 'tell application "System Events" to tell (first process whose bundle identifier is "com.bentownsend.riplay") to click (first button of window 1 whose subrole is "AXCloseButton")']),
};

try {
  step(`Installing ${VERSIONS[0]} in ${installDir}`);
  fs.rmSync(installed, { recursive: true, force: true });
  fs.mkdirSync(installDir, { recursive: true });
  sh('/usr/bin/ditto', [path.join(out, VERSIONS[0], 'mac-arm64', 'Riplay.app'), installed]);
  fs.rmSync(log, { force: true });

  for (const [i, how] of Object.keys(QUITS).entries()) {
    const from = VERSIONS[i];
    const to = VERSIONS[i + 1];
    step(`${from} -> ${to}, quitting with ${how}`);
    offer(to);
    sh('/usr/bin/open', [installed]);
    await waitFor(`${to} to be staged`, () => fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes(`Riplay ${to} is ready`), 180_000);
    await sleep(2000); // let the window settle
    QUITS[how]();
    await waitFor('Riplay to quit', () => !running(), 30_000);
    await waitFor(`the installed app to become ${to}`, () => version() === to, 60_000);
    sh('/usr/bin/codesign', ['--verify', '--deep', '--strict', installed]);
    const quarantined = sh('/usr/bin/xattr', [installed]).includes('com.apple.quarantine');
    console.log(`Installed ${version()}, signature OK, quarantined: ${quarantined}`);
    if (quarantined) throw new Error('The update is quarantined, so Gatekeeper would prompt');
    await waitFor('the staging folder to be removed', () => !fs.existsSync(path.join(userData, 'update')) || fs.readdirSync(path.join(userData, 'update')).length === 0, 30_000);
  }

  step(`Opening ${version()} once more`);
  offered = VERSIONS[2]; // nothing newer on offer
  sh('/usr/bin/open', [installed]);
  await waitFor('Riplay to open', running, 30_000);
  await sleep(5000);
  if (!running()) throw new Error('The updated Riplay did not stay open');
  QUITS['Cmd+Q']();
  await waitFor('Riplay to quit', () => !running(), 30_000);
  console.log('\nRehearsal passed. update.log:\n' + fs.readFileSync(log, 'utf8'));
} finally {
  server.close();
}
