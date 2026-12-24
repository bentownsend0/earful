// Decides whether an update is safe to install (ADR 0005). Pure, so it can be tested without Electron.
const crypto = require('node:crypto');
const fs = require('node:fs');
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

// Checks the signature over latest.yml's exact bytes, then reads the version and installer hash from it.
// Strict: js-yaml refuses duplicate keys, and anything Riplay's offline NSIS installer never uses is refused.
function readSigned(yml, sig, publicKey = RELEASE_KEY) {
  if (!crypto.verify(null, yml, publicKey, Buffer.from(String(sig).trim(), 'base64'))) {
    throw new Error('latest.yml signature does not match the Release key');
  }
  const doc = yaml.load(yml.toString('utf8'));
  const { version, sha512, files } = doc ?? {};
  const ok = typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)
    && typeof sha512 === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(sha512)
    && typeof doc.path === 'string' && /^Riplay-Setup-[\d.]+\.exe$/.test(doc.path)
    && Array.isArray(files) && files.length === 1 && files[0].sha512 === sha512 && files[0].url === doc.path
    && !('packages' in doc) && !doc.isAdminRightsRequired && !files[0].isAdminRightsRequired; // no web installer, no UAC
  if (!ok) throw new Error('latest.yml is not a single offline installer with a matching sha512');
  return { version, sha512, path: doc.path };
}

// The 3-day wait runs from when this PC first saw the signed installer hash, so swapping assets on an old
// release can't skip it. `seen` is { sha512, at } from the last check; store the returned `seen` for the next one.
function pickUpdate({ yml, sig, current, seen, now = Date.now(), publicKey }) {
  const signed = readSigned(yml, sig, publicKey);
  if (!newer(signed.version, current)) return { update: null, seen };
  // A record that's corrupt or dated in the future (clock moved back) restarts the wait.
  const valid = seen?.sha512 === signed.sha512 && Number.isFinite(seen.at) && seen.at <= now;
  const first = valid ? seen : { sha512: signed.sha512, at: now };
  return { update: now - first.at >= WAIT_MS ? signed : null, seen: first };
}

const fileSha512 = (file) => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha512');
  fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('base64')));
});

module.exports = { RELEASE_KEY, WAIT_MS, newer, readSigned, pickUpdate, fileSha512 };
