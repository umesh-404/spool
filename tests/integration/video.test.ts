import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { videoChoices } from '../../src/shared/formats';
import type { JobProgress, VideoContainer, VideoInfo } from '../../src/shared/types';
import { base, harness, never } from './harness';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => void (h = await harness({ copyEngine: true })));
afterAll(() => h.dispose());

describe('video downloads', () => {
  let info: VideoInfo;
  beforeAll(async () => void (info = (await h.engine.analyze(`${base}/film.mpd`, h.settings, never)) as VideoInfo));

  it('lists every stream and offers 2160p60 first', () => {
    expect(info.streams).toHaveLength(6);
    expect(videoChoices(info, 'mkv').map((c) => c.key)).toEqual(['2160p60', '1080p', '360p']);
    expect(videoChoices(info, 'h264').map((c) => c.key)).toEqual(['1080p', '360p']);
  });

  it.concurrent.each<[VideoContainer, string, string]>([
    ['mkv', '.mkv', '3840×2160 at 60 fps, VP9, Opus'],
    ['mp4', '.mp4', '3840×2160 at 60 fps, VP9, AAC'],
    ['webm', '.webm', '3840×2160 at 60 fps, VP9, Opus'],
    ['h264', '.mp4', '1920×1080, H.264, AAC'],
  ])('saves the best %s', async (container, ext, actual) => {
    const best = videoChoices(info, container)[0]!;
    const j = h.job({ kind: 'video', container, video: best.video.id, audio: best.audio!.id, maxRes: best.res }, { label: `${best.key}, x`, expectedBytes: best.bytes });
    const seen: JobProgress[] = [];
    const statuses: string[] = [];
    const r = await h.engine.download(j, h.settings, never, { onStatus: (s) => statuses.push(s), onProgress: (p) => seen.push(p) });
    expect(r.actual).toBe(actual);
    expect(path.basename(r.path)).toBe(`Test - what-why 🎬 '日本語' [${best.key}]${ext}`);
    expect(await readdir(j.outputDir)).toHaveLength(1);
    expect(statuses).toContain('downloading');
    const f = seen.map((p) => p.fraction).filter((x) => x !== null);
    expect(f.length).toBeGreaterThan(1);
    expect(f).toEqual([...f].sort((a, b) => a - b));
    expect(f.at(-1)).toBeGreaterThan(0.95);
  });
});
