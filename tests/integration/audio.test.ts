import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import { harness, never, quiet } from './harness';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => void (h = await harness()));
afterAll(() => h.dispose());

describe('audio downloads', () => {
  it.concurrent.each([
    ['original', '.opus', /^Opus/], ['mp3', '.mp3', /^MP3, 3\d\d kbps/], ['m4a', '.m4a', /^AAC/],
    ['opus', '.opus', /^Opus/], ['flac', '.flac', /^FLAC/], ['wav', '.wav', /^PCM/],
  ] as const)('saves %s audio', async (target, ext, actual) => {
    const r = await h.engine.download(h.job({ kind: 'audio', target, audio: null }), h.settings, never, quiet);
    expect(path.extname(r.path)).toBe(ext);
    expect(r.actual).toMatch(actual);
  });
});
