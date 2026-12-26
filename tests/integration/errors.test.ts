import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { EngineError } from '../../src/main/engine';
import type { Selection } from '../../src/shared/types';
import { base, harness, never, quiet } from './harness';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => void (h = await harness()));
afterAll(() => h.dispose());

describe('failures', () => {
  it.concurrent('explains failures', async () => {
    const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e instanceof EngineError ? e.info.code : String(e)));
    const pick: Selection = { kind: 'exact', video: 'avc-360', audio: null };
    await writeFile(path.join(h.dir, 'a-file'), 'x');
    const results = await Promise.all([
      code(h.engine.analyze(`${base}/missing.mp4`, h.settings, never)),
      code(h.engine.analyze('http://127.0.0.1:9/x', h.settings, never)),
      code(h.engine.download(h.job(pick, { url: `${base}/broken/film.mpd` }), h.settings, never, quiet)),
      code(h.engine.download(h.job({ kind: 'exact', video: 'nope', audio: null }), h.settings, never, quiet)),
      code(h.engine.download(h.job(pick, {}, path.join(h.dir, 'a-file')), h.settings, never, quiet)),
      code(h.engine.download(h.job(pick, { expectedBytes: 1e16 }), h.settings, never, quiet)),
      code(h.engine.analyze(`${base}/film.mpd`, { ...h.settings, cookies: { type: 'file', path: path.join(h.dir, 'no.txt') } }, never)),
    ]);
    expect(results).toEqual(['gone', 'offline', 'forbidden', 'format', 'folder', 'disk-full', 'cookies']);
  });
});
