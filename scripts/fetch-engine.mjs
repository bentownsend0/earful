// Downloads the Windows Engine (yt-dlp, ffmpeg, ffprobe, Deno) into engine/. Versions and SHA-256
// digests are pinned, so CI tests exactly what ships. See docs/adr/0003-bundled-engine.md.
// To upgrade: change the version, then copy the digest from the publisher's checksum file.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const engineDir = path.join(root, 'engine');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'riplay-engine-'));

const FFMPEG = 'ffmpeg-N-130659-g2e805fa820-win64-gpl';
const SOURCES = [
  {
    file: 'yt-dlp.exe',
    url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe',
    sha256: '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6',
  },
  {
    file: `${FFMPEG}.zip`,
    url: `https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-12-24-14-01/${FFMPEG}.zip`,
    sha256: '8ce29810a646883ab2be9e8d13a920159f1164bb5a613307720eb238297362b6',
    extract: [`${FFMPEG}/bin/ffmpeg.exe`, `${FFMPEG}/bin/ffprobe.exe`],
  },
  {
    file: 'deno-x86_64-pc-windows-msvc.zip',
    url: 'https://github.com/denoland/deno/releases/download/v2.9.10/deno-x86_64-pc-windows-msvc.zip',
    sha256: 'a450f28de01bcad49005eb4a1963883e871c19a0a1f642292882e5d079f3482d',
    extract: ['deno.exe'],
  },
];

async function download(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

fs.rmSync(engineDir, { recursive: true, force: true });
fs.mkdirSync(engineDir, { recursive: true });

for (const source of SOURCES) {
  const data = await download(source.url);
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== source.sha256) throw new Error(`Checksum mismatch for ${source.file}: got ${actual}, expected ${source.sha256}`);
  const saved = path.join(work, source.file);
  fs.writeFileSync(saved, data);
  if (!source.extract) {
    fs.copyFileSync(saved, path.join(engineDir, source.file));
  } else {
    // tar reads zips on Windows 10+ and macOS.
    execFileSync('tar', ['-xf', saved, '-C', work, ...source.extract]);
    for (const entry of source.extract) fs.copyFileSync(path.join(work, entry), path.join(engineDir, path.basename(entry)));
  }
  console.log(`ok  ${source.file} (${(data.length / 1e6).toFixed(0)} MB)`);
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`Engine ready in ${engineDir}:`, fs.readdirSync(engineDir).join(', '));
