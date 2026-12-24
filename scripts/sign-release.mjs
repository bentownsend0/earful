// Signs a draft release's latest.yml with the offline Release key, then publishes it (ADR 0005).
// Usage: npm run sign-release -- v0.1.0 (the tag must exist in this clone, made from a commit you've reviewed)
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const trust = createRequire(import.meta.url)('../src/trust.js');
const REPO = 'bentownsend0/riplay';
const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+$/.test(tag || '')) throw new Error('Usage: npm run sign-release -- v1.2.3');
const keyFile = process.env.RIPLAY_RELEASE_KEY || path.join(os.homedir(), '.config/riplay/release-key.pem');

// Always act as the personal account, whatever gh's active account is.
const env = { ...process.env, GH_TOKEN: execFileSync('gh', ['auth', 'token', '-u', 'bentownsend0'], { encoding: 'utf8' }).trim() };
const gh = (...args) => execFileSync('gh', [...args, '-R', REPO], { env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });

// The draft and its files come from GitHub, so trust nothing in them until it's tied to a commit we reviewed here.
const commit = execFileSync('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`], { encoding: 'utf8' }).trim();
if (gh('release', 'view', tag, '--json', 'isDraft', '-q', '.isDraft').trim() !== 'true') {
  throw new Error(`${tag} is already published. Only a fresh draft can be signed, so the 3-day wait starts when it goes out.`);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-sign-'));
gh('release', 'download', tag, '-D', dir, '-p', 'latest.yml', '-p', 'Riplay-Setup-*.exe');
// Sigstore provenance from the Release workflow: proves GitHub Actions built these exact bytes from that commit.
for (const file of fs.readdirSync(dir)) {
  gh('attestation', 'verify', path.join(dir, file), '--signer-workflow', `${REPO}/.github/workflows/release.yml`,
    '--source-digest', commit, '--source-ref', `refs/tags/${tag}`, '--deny-self-hosted-runners');
}
const yml = fs.readFileSync(path.join(dir, 'latest.yml'));
const sig = crypto.sign(null, yml, fs.readFileSync(keyFile)).toString('base64');

// Refuse to sign anything that doesn't describe this tag's installer exactly.
const { version, sha512 } = trust.readSigned(yml, sig); // also proves the key matches the one built into Riplay
if (`v${version}` !== tag) throw new Error(`latest.yml says ${version}, not ${tag}`);
const exe = path.join(dir, `Riplay-Setup-${version}.exe`);
if ((await trust.fileSha512(exe)) !== sha512) throw new Error('The installer does not match the sha512 in latest.yml');

fs.writeFileSync(path.join(dir, 'latest.yml.sig'), sig);
gh('release', 'upload', tag, path.join(dir, 'latest.yml.sig'), '--clobber');
gh('release', 'edit', tag, '--draft=false');
console.log(`Signed and published ${tag}. Installed copies install it 3 days after they first see it.`);
console.log(`Verified installer, for a first install by USB stick: ${exe}`);
