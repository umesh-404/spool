import { execFile } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const root = path.resolve(import.meta.dirname, '..', '..');
export const bin = path.join(root, 'vendor', 'bin');
const media = path.join(root, 'vendor', 'cache', 'test-media');
const SECONDS = 4;

const VIDEO = [
  { id: 'avc-360', file: 'v360.mp4', w: 640, h: 360, fps: 30, enc: ['-c:v', 'libx264', '-preset', 'ultrafast'], codecs: 'avc1.4d401e', mime: 'video/mp4', bw: 400_000 },
  { id: 'avc-1080', file: 'v1080.mp4', w: 1920, h: 1080, fps: 30, enc: ['-c:v', 'libx264', '-preset', 'ultrafast'], codecs: 'avc1.640028', mime: 'video/mp4', bw: 2_000_000 },
  { id: 'vp9-1080', file: 'v1080.webm', w: 1920, h: 1080, fps: 30, enc: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M'], codecs: 'vp09.00.40.08', mime: 'video/webm', bw: 2_100_000 },
  { id: 'vp9-2160', file: 'v2160.webm', w: 3840, h: 2160, fps: 60, enc: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-b:v', '4M'], codecs: 'vp09.00.51.08', mime: 'video/webm', bw: 6_000_000 },
];
const AUDIO = [
  { id: 'aac', file: 'a.m4a', enc: ['-c:a', 'aac', '-b:a', '128k'], codecs: 'mp4a.40.2', mime: 'audio/mp4', bw: 128_000 },
  { id: 'opus', file: 'a.webm', enc: ['-c:a', 'libopus', '-b:a', '160k'], codecs: 'opus', mime: 'audio/webm', bw: 160_000 },
];

async function build(): Promise<void> {
  await mkdir(media, { recursive: true });
  const ff = path.join(bin, 'ffmpeg.exe');
  await Promise.all([
    ...VIDEO.map((v) => existsSync(path.join(media, v.file)) || run(ff, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=${v.w}x${v.h}:r=${v.fps}:d=${SECONDS}`, '-pix_fmt', 'yuv420p', ...v.enc, path.join(media, v.file)])),
    ...AUDIO.map((a) => existsSync(path.join(media, a.file)) || run(ff, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${SECONDS}`, '-ac', '2', ...a.enc, path.join(media, a.file)])),
  ]);
  const rep = (r: { id: string; file: string; codecs: string; mime: string; bw: number; w?: number; h?: number; fps?: number }) =>
    `<AdaptationSet mimeType="${r.mime}"><Representation id="${r.id}" codecs="${r.codecs}" bandwidth="${r.bw}"${r.w ? ` width="${r.w}" height="${r.h}" frameRate="${r.fps}"` : ' audioSamplingRate="48000"'}><BaseURL>${r.file}</BaseURL></Representation></AdaptationSet>`;
  await writeFile(path.join(media, 'en.vtt'), 'WEBVTT\n\n00:00.500 --> 00:02.000\nHello\n');
  const text = '<AdaptationSet mimeType="text/vtt" contentType="text" lang="en"><Representation id="en" bandwidth="100"><BaseURL>en.vtt</BaseURL></Representation></AdaptationSet>';
  await writeFile(
    path.join(media, 'film.mpd'),
    `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT${SECONDS}S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period>${[...VIDEO, ...AUDIO].map(rep).join('')}${text}</Period></MPD>`,
  );
}

/** Serves the test media. "/slow/..." is throttled so tests can pause mid-transfer; "/broken/..." fails partway;
 * "/hang/..." never answers. Pass `seen` to record what was asked for. */
export function serve(port: number, seen?: string[]): Promise<http.Server> {
  const types: Record<string, string> = { '.mpd': 'application/dash+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4a': 'audio/mp4', '.vtt': 'text/vtt' };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x');
    seen?.push(url.pathname);
    if (url.pathname.startsWith('/hang/')) return;
    const [, mode, name] = /^\/(?:(slow|broken)\/)?([\w.-]+)$/.exec(url.pathname) ?? [];
    const file = name && path.join(media, name);
    if (!file || !existsSync(file)) return void res.writeHead(404).end('nope');
    const size = (await stat(file)).size;
    if (mode === 'broken' && !name.endsWith('.mpd')) return void res.writeHead(403).end();
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size) return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
    res.writeHead(range ? 206 : 200, {
      'content-type': types[path.extname(file)] ?? 'application/octet-stream',
      'content-length': end - start + 1,
      'accept-ranges': 'bytes',
      ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === 'HEAD') return void res.end();
    if (mode !== 'slow' || name.endsWith('.mpd')) return void createReadStream(file, { start, end }).pipe(res);
    const data = (await readFile(file)).subarray(start, end + 1);
    for (let i = 0; i < data.length && !res.destroyed; i += 16_384) {
      res.write(data.subarray(i, i + 16_384));
      await new Promise((r) => setTimeout(r, 40));
    }
    res.end();
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)));
}

export const PORT = Number(process.env.SPOOL_TEST_PORT ?? 18_431);
export default async function setup(): Promise<() => void> {
  await build();
  const server = await serve(PORT);
  return () => {
    server.closeAllConnections();
    server.close();
  };
}
