// Builds the tiny Mac helper that swaps the staged update with the installed app (ADR 0006).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const out = path.join(root, 'helper', 'riplay-swap');
fs.mkdirSync(path.dirname(out), { recursive: true });
execFileSync('cc', ['-O2', '-Wall', '-Werror', '-arch', 'arm64', '-mmacosx-version-min=12.0', '-o', out, path.join(root, 'tools', 'riplay-swap.c')], { stdio: 'inherit' });
console.log(`Built ${out}`);
