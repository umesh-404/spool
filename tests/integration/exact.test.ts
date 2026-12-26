import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Selection } from '../../src/shared/types';
import { harness, never, quiet } from './harness';
import { bin } from './media';

const run = promisify(execFile);

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => void (h = await harness()));
afterAll(() => h.dispose());

describe('exact streams and fallbacks', () => {
  it.concurrent('saves exact streams, and never overwrites an existing file', async () => {
    const out = path.join(h.dir, 'same');
    const pick: Selection = { kind: 'exact', video: 'avc-360', audio: null };
    const a = await h.engine.download(h.job(pick, {}, out), h.settings, never, quiet);
    const b = await h.engine.download(h.job(pick, {}, out), h.settings, never, quiet);
    expect(a.actual).toBe('640×360, H.264, no sound');
    expect(b.path).toMatch(/ \(2\)\.mp4$/);
    expect((await readdir(out)).length).toBe(2);
    const both = await h.engine.download(h.job({ kind: 'exact', video: 'avc-1080', audio: 'aac' }), h.settings, never, quiet);
    expect(both.actual).toBe('1920×1080, H.264, AAC');
  });

  it.concurrent('falls back to the quality limit when a stream id has changed', async () => {
    const r = await h.engine.download(h.job({ kind: 'video', container: 'mkv', video: 'gone', audio: 'gone2', maxRes: 1080 }), h.settings, never, quiet);
    expect(r.actual).toMatch(/^1920×1080/);
  });

  it.concurrent.each(['mkv', 'mp4', 'webm'] as const)('puts subtitles inside %s', async (container) => {
    const extras = { subtitles: ['en'], subtitleMode: 'embed' as const, cover: false, metadata: true, removeSponsors: false };
    const sel: Selection = { kind: 'video', container, video: null, audio: null, maxRes: 1080 };
    const r = await h.engine.download(h.job(sel, { extras }), h.settings, never, quiet);
    expect(r.notes).toEqual([]);
    expect(await readdir(path.dirname(r.path))).toHaveLength(1);
    const { stdout } = await run(path.join(bin, 'ffprobe.exe'), ['-v', 'error', '-select_streams', 's', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', r.path]);
    expect(stdout.trim()).toMatch(/subrip|mov_text|webvtt/);
  });

  it.concurrent('saves subtitles beside the video, and says when one is missing', async () => {
    const extras = { subtitles: ['en', 'xx'], subtitleMode: 'files' as const, cover: false, metadata: true, removeSponsors: false };
    const r = await h.engine.download(h.job({ kind: 'video', container: 'mkv', video: null, audio: null, maxRes: 360 }, { extras, title: 'Subs' }), h.settings, never, quiet);
    expect((await readdir(path.dirname(r.path))).sort()).toEqual(['Subs [360p].en.srt', 'Subs [360p].mkv']);
    expect(r.notes).toEqual(['Only 1 of 2 subtitle languages could be saved.']);
  });
});
