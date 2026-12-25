// Decides whether an update is safe to install (ADR 0005). Pure, so it can be tested without Electron.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

// Public half of the Release key. The private half lives only on Ben's Mac (scripts/sign-release.mjs).
const RELEASE_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA9n+xAMODnclJbs1duOTWIPj6y0++DGygS1KlWkyrwWI=
-----END PUBLIC KEY-----`;

const WAIT_MS = 3 * 24 * 60 * 60 * 1000;

const newer = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
};

// What each platform's manifest may list (ADR 0006). The first file is the update; the rest only ride along (the
// Mac dmg is for first installs). Each platform only reads its own manifest name, so one can't stand in for the other.
const PLATFORMS = {
  win: { manifest: 'latest.yml', files: (v) => [`Riplay-Setup-${v}.exe`] },
  mac: { manifest: 'latest-mac.yml', files: (v) => [`Riplay-${v}-arm64-mac.zip`, `Riplay-${v}-arm64.dmg`] },
};

const SHA512 = /^[A-Za-z0-9+/]{86}==$/;

// Checks the signature over the manifest's exact bytes, then reads the version and file hashes from it.
// Strict: js-yaml refuses duplicate keys, and the manifest must list exactly this version's files for the platform,
// with nothing Riplay never uses (web installers, admin rights).
function readSigned(yml, sig, publicKey = RELEASE_KEY, platform = 'win') {
  const spec = PLATFORMS[platform];
  if (!spec) throw new Error(`Unknown platform: ${platform}`);
  if (!crypto.verify(null, yml, publicKey, Buffer.from(String(sig).trim(), 'base64'))) {
    throw new Error(`${spec.manifest} signature does not match the Release key`);
  }
  const doc = yaml.load(yml.toString('utf8'));
  const { version, sha512, files } = doc ?? {};
  const names = typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? spec.files(version) : null;
  const ok = names !== null
    && typeof sha512 === 'string' && SHA512.test(sha512) && doc.path === names[0]
    && Array.isArray(files) && files.length === names.length
    && names.every((name) => files.filter((f) => f?.url === name).length === 1)
    && files.every((f) => typeof f.sha512 === 'string' && SHA512.test(f.sha512)
      && Number.isSafeInteger(f.size) && f.size > 0 && !f.isAdminRightsRequired)
    && files.find((f) => f.url === names[0]).sha512 === sha512
    && !('packages' in doc) && !doc.isAdminRightsRequired; // no web installer, no UAC
  if (!ok) throw new Error(`${spec.manifest} does not list exactly the ${platform} files of one version`);
  const listed = names.map((name) => {
    const f = files.find((x) => x.url === name);
    return { name, sha512: f.sha512, size: f.size };
  });
  return { version, sha512, path: doc.path, size: listed[0].size, files: listed };
}

// The 3-day wait runs from when this PC first saw the signed installer hash, so swapping assets on an old
// release can't skip it. `seen` is { sha512, at } from the last check; store the returned `seen` for the next one.
function pickUpdate({ yml, sig, current, seen, now = Date.now(), publicKey, platform = 'win', waitMs = WAIT_MS }) {
  const signed = readSigned(yml, sig, publicKey, platform);
  if (!newer(signed.version, current)) return { update: null, seen };
  // A record that's corrupt or dated in the future (clock moved back) restarts the wait.
  const valid = seen?.sha512 === signed.sha512 && Number.isFinite(seen.at) && seen.at <= now;
  const first = valid ? seen : { sha512: signed.sha512, at: now };
  return { update: now - first.at >= waitMs ? signed : null, seen: first };
}

const fileSha512 = (file) => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha512');
  fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('base64')));
});

// Checks every file a signed manifest lists against its size and sha512, in `dir`. Returns their paths.
async function checkFiles(dir, signed) {
  const paths = [];
  for (const { name, sha512, size } of signed.files) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) throw new Error(`${name} is missing`);
    if (fs.statSync(file).size !== size || (await fileSha512(file)) !== sha512) {
      throw new Error(`${name} does not match its size and sha512 in the manifest. Do not install it.`);
    }
    paths.push(file);
  }
  return paths;
}

module.exports = { RELEASE_KEY, WAIT_MS, PLATFORMS, newer, readSigned, pickUpdate, fileSha512, checkFiles };
