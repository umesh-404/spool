// Downloads the pinned yt-dlp, Deno and ffmpeg builds into vendor/bin.
// Every archive must match the SHA-256 in tools.lock.json, or nothing is installed.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import path from 'node:path';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const cache = path.join(root, 'vendor', 'cache');
const bin = path.join(root, 'vendor', 'bin');
const lock = JSON.parse(await readFile(path.join(import.meta.dirname, 'tools.lock.json'), 'utf8'));

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

async function install(name, tool) {
  const stamp = path.join(bin, `.${name}.sha256`);
  const targets = tool.folder ? [path.join(bin, tool.folder)] : Object.values(tool.extract).map((t) => path.join(bin, t));
  if (targets.every(existsSync) && existsSync(stamp) && (await readFile(stamp, 'utf8')) === tool.sha256) {
    console.log(`${name} ${tool.version}: already installed`);
    return;
  }
  const archive = path.join(cache, tool.file);
  if (!existsSync(archive) || (await sha256(archive)) !== tool.sha256) {
    console.log(`${name} ${tool.version}: downloading`);
    const res = await fetch(tool.url);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status} from ${tool.url}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(`${archive}.part`));
    const actual = await sha256(`${archive}.part`);
    if (actual !== tool.sha256) {
      await rm(`${archive}.part`);
      throw new Error(`${name}: checksum mismatch. Expected ${tool.sha256}, got ${actual}`);
    }
    await rename(`${archive}.part`, archive);
  }
  const out = await mkdtemp(path.join(cache, 'x-'));
  // bsdtar ships with Windows 10+ and reads zip files.
  const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  await run(tar, ['-xf', archive, '-C', out, ...Object.keys(tool.extract ?? {})]);
  if (tool.folder) {
    await rm(targets[0], { recursive: true, force: true });
    await rename(out, targets[0]);
  } else {
    for (const [from, to] of Object.entries(tool.extract)) await copyFile(path.join(out, from), path.join(bin, to));
    await rm(out, { recursive: true });
  }
  await writeFile(stamp, tool.sha256);
  console.log(`${name} ${tool.version}: installed`);
}

await mkdir(cache, { recursive: true });
await mkdir(bin, { recursive: true });
await Promise.all(Object.entries(lock).map(([name, tool]) => install(name, tool)));
