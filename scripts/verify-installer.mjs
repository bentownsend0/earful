// Downloads a published release's installer and checks it against the signed manifest, using the Release key
// in this checkout. For a first install, when the copy sign-release kept is gone (ADRs 0005 and 0006).
// Usage: npm run verify-installer -- v0.2.0 [--mac]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const trust = createRequire(import.meta.url)('../src/trust.js');
const args = process.argv.slice(2);
const platform = args.includes('--mac') ? 'mac' : 'win';
const tag = args.find((a) => !a.startsWith('--'));
if (!/^v\d+\.\d+\.\d+$/.test(tag || '') || args.some((a) => a.startsWith('--') && a !== '--mac')) {
  throw new Error('Usage: npm run verify-installer -- v1.2.3 [--mac]');
}
const { manifest } = trust.PLATFORMS[platform];
const patterns = platform === 'mac' ? ['Riplay-*-arm64-mac.zip', 'Riplay-*-arm64.dmg'] : ['Riplay-Setup-*.exe'];
const env = { ...process.env, GH_TOKEN: execFileSync('gh', ['auth', 'token', '-u', 'bentownsend0'], { encoding: 'utf8' }).trim() };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-verify-'));
execFileSync('gh', ['release', 'download', tag, '-D', dir, '-p', manifest, '-p', `${manifest}.sig`,
  ...patterns.flatMap((p) => ['-p', p]), '-R', 'bentownsend0/riplay'], { env, stdio: 'inherit' });

const info = trust.readSigned(fs.readFileSync(path.join(dir, manifest)), fs.readFileSync(path.join(dir, `${manifest}.sig`), 'utf8'), undefined, platform);
if (`v${info.version}` !== tag) throw new Error(`${manifest} says ${info.version}, not ${tag}`);
const files = await trust.checkFiles(dir, info);
console.log(`Verified: ${platform === 'mac' ? files[1] : files[0]}`);
