import { cp, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../../src/main/engine';
import { defaultSettings } from '../../src/main/settings';
import type { Job, JobRequest, Selection } from '../../src/shared/types';
import { bin, PORT } from './media';

export const base = `http://127.0.0.1:${PORT}`;
export const quiet = { onStatus: () => {}, onProgress: () => {} };
export const never = new AbortController().signal;
let n = 0;

/**
 * Runs the real tools against a data folder with a space and non-Latin letters in its name, as in many real user names.
 * With `copyEngine`, yt-dlp itself lives there too. That costs one slow antivirus scan, so only one suite does it.
 */
export async function harness({ copyEngine = false } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'spool tést 名-'));
  const home = copyEngine ? path.join(dir, 'engine') : path.join(bin, 'yt-dlp');
  if (copyEngine) await cp(path.join(bin, 'yt-dlp'), home, { recursive: true });
  const engine = new Engine({ ytdlp: path.join(home, 'yt-dlp.exe'), ffmpegDir: bin, deno: path.join(bin, 'deno.exe'), cacheDir: path.join(dir, 'cache'), scratchDir: path.join(dir, 'scratch') });
  const settings = defaultSettings(path.join(dir, 'out'));
  const job = (selection: Selection, patch: Partial<JobRequest> = {}, out = path.join(dir, `out-${n}`)): Job => ({
    id: `job-${n++}`, outputDir: out, status: 'queued', error: null, result: null, addedAt: 0,
    progress: { fraction: null, downloaded: 0, total: null, speed: null, eta: null, step: null },
    request: {
      url: `${base}/film.mpd`, title: 'Test: what/why? 🎬 "日本語"', channel: 'Chan', thumbnail: null, duration: 4, selection, label: '', expectedBytes: null, playlist: null,
      extras: { subtitles: [], subtitleMode: 'embed', cover: true, metadata: true, removeSponsors: false }, ...patch,
    },
  });
  return { dir, engine, settings, job, dispose: () => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) };
}
