// Downloads a published release's installer and checks it against the signed latest.yml, using the Release key
// in this checkout. For a first install, when the copy sign-release kept is gone (ADR 0005).
// Usage: npm run verify-installer -- v0.1.0
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const trust = createRequire(import.meta.url)('../src/trust.js');
const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+$/.test(tag || '')) throw new Error('Usage: npm run verify-installer -- v1.2.3');
const env = { ...process.env, GH_TOKEN: execFileSync('gh', ['auth', 'token', '-u', 'bentownsend0'], { encoding: 'utf8' }).trim() };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-verify-'));
execFileSync('gh', ['release', 'download', tag, '-D', dir, '-p', 'latest.yml', '-p', 'latest.yml.sig', '-p', 'Riplay-Setup-*.exe', '-R', 'bentownsend0/riplay'], { env, stdio: 'inherit' });

const { version, sha512, path: exeName } = trust.readSigned(fs.readFileSync(path.join(dir, 'latest.yml')), fs.readFileSync(path.join(dir, 'latest.yml.sig'), 'utf8'));
if (`v${version}` !== tag) throw new Error(`latest.yml says ${version}, not ${tag}`);
const exe = path.join(dir, exeName);
if ((await trust.fileSha512(exe)) !== sha512) throw new Error('The installer does not match the signed latest.yml. Do not install it.');
console.log(`Verified: ${exe}`);
