// Signs a draft release's manifests (latest.yml for Windows, latest-mac.yml for Mac) with the offline Release key,
// then publishes it (ADRs 0005 and 0006).
// Usage: npm run sign-release -- v0.2.0 [--sign-only]
// The tag must exist in this clone, made from a commit you've reviewed. --sign-only uploads the signatures but leaves
// the release a draft, so a test run can't publish anything.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const trust = createRequire(import.meta.url)('../src/trust.js');
const REPO = 'bentownsend0/riplay';
const args = process.argv.slice(2);
const signOnly = args.includes('--sign-only');
const tag = args.find((a) => !a.startsWith('--'));
if (!/^v\d+\.\d+\.\d+$/.test(tag || '') || args.some((a) => a.startsWith('--') && a !== '--sign-only')) {
  throw new Error('Usage: npm run sign-release -- v1.2.3 [--sign-only]');
}
const keyFile = process.env.RIPLAY_RELEASE_KEY || path.join(os.homedir(), '.config/riplay/release-key.pem');

// Always act as the personal account, whatever gh's active account is.
const env = { ...process.env, GH_TOKEN: execFileSync('gh', ['auth', 'token', '-u', 'bentownsend0'], { encoding: 'utf8' }).trim() };
const gh = (...a) => execFileSync('gh', [...a, '-R', REPO], { env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });

// The draft and its files come from GitHub, so trust nothing in them until it's tied to a commit we reviewed here.
const commit = execFileSync('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`], { encoding: 'utf8' }).trim();
if (gh('release', 'view', tag, '--json', 'isDraft', '-q', '.isDraft').trim() !== 'true') {
  throw new Error(`${tag} is already published. Only a fresh draft can be signed, so the 3-day wait starts when it goes out.`);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-sign-'));
gh('release', 'download', tag, '-D', dir, '-p', 'latest.yml', '-p', 'latest-mac.yml',
  '-p', 'Riplay-Setup-*.exe', '-p', 'Riplay-*-arm64-mac.zip', '-p', 'Riplay-*-arm64.dmg');
// Sigstore provenance from the Release workflow: proves GitHub Actions built these exact bytes from that commit.
for (const file of fs.readdirSync(dir)) {
  gh('attestation', 'verify', path.join(dir, file), '--signer-workflow', `${REPO}/.github/workflows/release.yml`,
    '--source-digest', commit, '--source-ref', `refs/tags/${tag}`, '--deny-self-hosted-runners');
}

// Check both platforms completely before signing or uploading anything.
const key = fs.readFileSync(keyFile);
const signed = {};
for (const platform of ['win', 'mac']) {
  const { manifest } = trust.PLATFORMS[platform];
  const file = path.join(dir, manifest);
  if (!fs.existsSync(file)) throw new Error(`The draft has no ${manifest}`);
  const yml = fs.readFileSync(file);
  const sig = crypto.sign(null, yml, key).toString('base64');
  const info = trust.readSigned(yml, sig, undefined, platform); // also proves the key matches the one built into Riplay
  if (`v${info.version}` !== tag) throw new Error(`${manifest} says ${info.version}, not ${tag}`);
  const files = await trust.checkFiles(dir, info);
  signed[platform] = { sigFile: `${file}.sig`, sig, files };
}

for (const { sigFile, sig } of Object.values(signed)) fs.writeFileSync(sigFile, sig);
gh('release', 'upload', tag, signed.win.sigFile, signed.mac.sigFile, '--clobber');
if (signOnly) {
  console.log(`Signed ${tag}, still a draft (--sign-only). Run again without --sign-only to publish it.`);
} else {
  gh('release', 'edit', tag, '--draft=false');
  console.log(`Signed and published ${tag}. Installed copies install it 3 days after they first see it.`);
}
console.log(`Verified Windows installer, for a first install by USB stick: ${signed.win.files[0]}`);
console.log(`Verified Mac disk image, for a first install: ${signed.mac.files[1]}`);
