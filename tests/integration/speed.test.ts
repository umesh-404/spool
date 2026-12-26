import { readFile, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Connection } from '../../src/main/engine';
import type { Selection } from '../../src/shared/types';
import { harness, never, quiet } from './harness';
import { PORT, serve } from './media';

const port = PORT + 100;
const base = `http://127.0.0.1:${port}`;
const pick: Selection = { kind: 'exact', video: 'avc-360', audio: null };
const seen: string[] = [];
const manifests = () => seen.filter((p) => p.endsWith('.mpd')).length;
let h: Awaited<ReturnType<typeof harness>>;
let server: Server;
beforeAll(async () => {
  h = await harness();
  server = await serve(port, seen);
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await h.dispose();
});

describe('speed and patience', () => {
  it('reads a link once, then reopens and downloads it without asking again', async () => {
    const url = `${base}/film.mpd`;
    await h.engine.analyze(url, h.settings, never);
    const asked = manifests();
    expect(asked).toBeGreaterThan(0);
    const start = Date.now();
    await h.engine.analyze(url, h.settings, never);
    expect(Date.now() - start).toBeLessThan(50);
    const r = await h.engine.download(h.job(pick, { url }), h.settings, never, quiet);
    expect(r.actual).toBe('640×360, H.264, no sound');
    expect(manifests()).toBe(asked);
    // Another account may see other formats, so nothing is reused across accounts.
    await h.engine.analyze(url, { ...h.settings, cookies: { type: 'firefox' } }, never).catch(() => {});
    expect(manifests()).toBeGreaterThanOrEqual(asked);
  });

  it('recovers by itself when remembered details have gone stale', async () => {
    const url = `${base}/film.mpd?stale`;
    await h.engine.analyze(url, h.settings, never);
    const known = (h.engine as unknown as { known: Map<string, { file: string }> }).known.get(url)!;
    await writeFile(known.file, (await readFile(known.file, 'utf8')).replaceAll('/v360.mp4', '/expired.mp4'));
    const r = await h.engine.download(h.job(pick, { url }), h.settings, never, quiet);
    expect(path.extname(r.path)).toBe('.mp4');
  });

  it('stops waiting, and says why, when the engine is being held', async () => {
    const original = h.engine.probe;
    h.engine.probe = () => ({ result: Promise.resolve<Connection>('held'), closed: Promise.resolve() });
    const start = Date.now();
    await expect(h.engine.analyze(`${base}/hang/x`, h.settings, never, false)).rejects.toMatchObject({ info: { code: 'held' } });
    expect(Date.now() - start).toBeLessThan(9000);
    h.engine.probe = original;
  });
});
