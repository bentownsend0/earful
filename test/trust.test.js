const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const t = require('../src/trust');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const H = crypto.createHash('sha512').update('installer').digest('base64');
const make = (body) => Buffer.from(body);
const good = (extra = '') => make(`version: 0.2.0\nfiles:\n  - url: Riplay-Setup-0.2.0.exe\n    sha512: ${H}\n    size: 1\npath: Riplay-Setup-0.2.0.exe\nsha512: ${H}\nreleaseDate: '2026-12-24T00:00:00.000Z'\n${extra}`);
const yml = good();
const sign = (b) => crypto.sign(null, b, privateKey).toString('base64');
const sig = sign(yml);
const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2027-01-10T00:00:00Z');
const pick = (over) => t.pickUpdate({ yml, sig, current: '0.1.0', now, publicKey, ...over });

test('a signed, newer installer first seen 3 days ago is picked', () => {
  const seen = { sha512: H, at: now - 3 * DAY };
  const files = [{ name: 'Riplay-Setup-0.2.0.exe', sha512: H, size: 1 }];
  assert.deepEqual(pick({ seen }), { update: { version: '0.2.0', sha512: H, path: 'Riplay-Setup-0.2.0.exe', size: 1, files }, seen });
});

test('the wait starts when this PC first sees the installer hash', () => {
  const first = pick({});
  assert.deepEqual(first, { update: null, seen: { sha512: H, at: now } });
  assert.equal(pick({ seen: { sha512: H, at: now - 3 * DAY + 1 } }).update, null);
  // A different installer hash restarts the clock, even if an older one was seen long ago.
  assert.deepEqual(pick({ seen: { sha512: 'old', at: 0 } }).seen, { sha512: H, at: now });
  // Corrupt or future-dated records restart it rather than skipping or stalling it.
  for (const at of [null, undefined, 'x', now + DAY]) assert.deepEqual(pick({ seen: { sha512: H, at } }), first);
});

test('a tampered latest.yml, a wrong key or a missing signature is refused', () => {
  const tampered = make(yml.toString().replace('version: 0.2.0', 'version: 0.3.0'));
  assert.throws(() => pick({ yml: tampered }), /signature/);
  assert.throws(() => pick({ publicKey: t.RELEASE_KEY }), /signature/);
  assert.throws(() => pick({ sig: '' }), /signature/);
});

test('signed but ambiguous or unusual manifests are refused', () => {
  const bad = [
    good('version: 9.9.9\n'), // duplicate key
    good('isAdminRightsRequired: true\n'),
    good('packages:\n  x64: {}\n'),
    make(yml.toString().replace('    size: 1', '    size: 1\n    isAdminRightsRequired: true')),
    make(yml.toString().replaceAll('Riplay-Setup-0.2.0.exe', '')), // empty path and url
    make(yml.toString().replace(`    sha512: ${H}`, '    sha512: AAA==')), // files[] hash differs
    make(yml.toString().replaceAll(H, 'BBB==')), // not a sha512
    make(yml.toString().replaceAll('0.2.0.exe', '0.3.0.exe')), // file names a different version
    make(yml.toString().replace('    size: 1', '    size: 0')),
  ];
  for (const b of bad) assert.throws(() => pick({ yml: b, sig: sign(b) }), /does not list exactly|duplicat/);
  const crlf = make(yml.toString().replaceAll('\n', '\r\n'));
  assert.equal(pick({ yml: crlf, sig: sign(crlf) }).seen.sha512, H);
});

test('the same or an older version is skipped', () => {
  assert.deepEqual(pick({ current: '0.2.0' }), { update: null, seen: undefined });
  assert.equal(pick({ current: '0.10.0' }).update, null);
  assert.equal(t.newer('0.10.0', '0.9.9'), true);
});

test('fileSha512 matches the base64 sha512 electron-builder writes', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-')), 'x.exe');
  fs.writeFileSync(file, 'installer');
  assert.equal(await t.fileSha512(file), crypto.createHash('sha512').update('installer').digest('base64'));
});

// electron-builder's latest-mac.yml: the zip is the update, the dmg is for first installs.
const D = crypto.createHash('sha512').update('dmg').digest('base64');
const mac = (body = '') => make(`version: 0.2.0\nfiles:\n  - url: Riplay-0.2.0-arm64-mac.zip\n    sha512: ${H}\n    size: 5\n  - url: Riplay-0.2.0-arm64.dmg\n    sha512: ${D}\n    size: 6\npath: Riplay-0.2.0-arm64-mac.zip\nsha512: ${H}\nreleaseDate: '2026-12-24T00:00:00.000Z'\n${body}`);
const macYml = mac();
const pickMac = (over) => pick({ yml: macYml, sig: sign(macYml), platform: 'mac', ...over });

test('a signed latest-mac.yml gives the zip as the update and lists the dmg', () => {
  const { update } = pickMac({ seen: { sha512: H, at: now - 3 * DAY } });
  assert.equal(update.path, 'Riplay-0.2.0-arm64-mac.zip');
  assert.equal(update.size, 5);
  assert.deepEqual(update.files.map((f) => [f.name, f.sha512, f.size]), [
    ['Riplay-0.2.0-arm64-mac.zip', H, 5], ['Riplay-0.2.0-arm64.dmg', D, 6]]);
  assert.equal(pickMac({ waitMs: 0 }).update.version, '0.2.0'); // rehearsal builds shorten the wait
});

test('a signed manifest for one platform is refused on the other', () => {
  assert.throws(() => pick({ platform: 'mac' }), /does not list exactly the mac files/);
  assert.throws(() => pickMac({ platform: 'win' }), /does not list exactly the win files/);
  assert.throws(() => pick({ platform: 'linux' }), /Unknown platform/);
});

test('a latest-mac.yml with missing, extra, duplicate or mismatched files is refused', () => {
  const s = macYml.toString();
  const bad = [
    make(s.replace(/  - url: Riplay-0.2.0-arm64.dmg\n.*\n.*\n/, '')), // no dmg
    make(s.replace('path:', `  - url: Riplay-0.2.0-arm64.dmg\n    sha512: ${D}\n    size: 6\npath:`)), // dmg twice
    make(s.replace('path:', `  - url: evil.zip\n    sha512: ${D}\n    size: 6\npath:`)), // extra file
    make(s.replace('path: Riplay-0.2.0-arm64-mac.zip', 'path: Riplay-0.2.0-arm64.dmg')), // dmg as the update
    make(s.replace(`sha512: ${H}\nreleaseDate`, `sha512: ${D}\nreleaseDate`)), // top hash isn't the zip's
    make(s.replaceAll('0.2.0-arm64', '0.1.0-arm64')), // files from another version
    make(s.replaceAll('arm64', 'x64')),
  ];
  for (const b of bad) assert.throws(() => pickMac({ yml: b, sig: sign(b) }), /does not list exactly/);
});
