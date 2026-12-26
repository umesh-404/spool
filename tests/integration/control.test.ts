import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { Cancelled } from '../../src/main/engine';
import { base, harness, never } from './harness';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => void (h = await harness()));
afterAll(() => h.dispose());

describe('pause, resume and cleanup', () => {
  it.concurrent('pauses, keeps the partial file, resumes and cleans up', async () => {
    const j = h.job({ kind: 'exact', video: 'avc-1080', audio: null }, { url: `${base}/slow/film.mpd` });
    const stop = new AbortController();
    const first = h.engine.download(j, h.settings, stop.signal, { onStatus: () => {}, onProgress: (p) => p.downloaded > 400_000 && stop.abort() });
    await expect(first).rejects.toBeInstanceOf(Cancelled);
    expect((await readdir(h.engine.workDir(j))).some((f) => f.endsWith('.part'))).toBe(true);
    let start: number | null = null;
    const r = await h.engine.download(j, h.settings, never, { onStatus: () => {}, onProgress: (p) => (start ??= p.downloaded) });
    expect(start).toBeGreaterThan(200_000);
    expect(r.actual).toBe('1920×1080, H.264, no sound');
    expect(existsSync(path.join(j.outputDir, '.spool'))).toBe(false);
  });

  it('reports its version and leaves no scratch files behind', async () => {
    expect(await h.engine.version()).toMatch(/^\d{4}\.\d\d\.\d\d/);
    await new Promise((r) => setTimeout(r, 1500));
    expect(await readdir(path.join(h.dir, 'scratch'))).toEqual([]);
  });
});
