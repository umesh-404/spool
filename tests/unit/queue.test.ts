import { describe, expect, it, vi } from 'vitest';
import { downloadArgs, formatArgs } from '../../src/main/args';
import { Cancelled, EngineError, ProgressTracker, type DownloadHooks } from '../../src/main/engine';
import { Queue } from '../../src/main/queue';
import { applySettings, defaultSettings } from '../../src/main/settings';
import { parseRequest } from '../../src/main/validate';
import type { Job, JobRequest, JobResult } from '../../src/shared/types';

const request: JobRequest = {
  url: 'https://youtu.be/a', title: 't', channel: null, thumbnail: null, duration: 1, label: '', expectedBytes: null, playlist: null,
  selection: { kind: 'video', container: 'mkv', video: '401', audio: '251', maxRes: 2160 },
  extras: { subtitles: [], subtitleMode: 'embed', cover: true, metadata: true, removeSponsors: false },
};
const result: JobResult = { path: 'x', bytes: 1, actual: '', notes: [] };
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup(concurrent = 2) {
  const calls: { job: Job; hooks: DownloadHooks; resolve: (r: JobResult) => void; reject: (e: unknown) => void }[] = [];
  const cleanup = vi.fn(async () => {});
  const onIdle = vi.fn();
  const queue = new Queue({
    engine: {
      download: (job, _s, signal, hooks) =>
        new Promise((resolve, reject) => {
          calls.push({ job, hooks, resolve, reject });
          signal.addEventListener('abort', () => setTimeout(() => reject(new Cancelled()), 1));
        }),
      cleanup,
    },
    settings: () => ({ ...defaultSettings('C:\\out'), concurrent }),
    onChange: () => {},
    onIdle,
  });
  const statuses = () => queue.list().map((j) => j.status);
  return { queue, calls, cleanup, onIdle, statuses };
}

describe('queue', () => {
  it('respects the limit and moves on as downloads finish or fail', async () => {
    const t = setup(2);
    t.queue.add([request, request, request]);
    expect(t.statuses()).toEqual(['preparing', 'preparing', 'queued']);
    t.calls[0]!.resolve(result);
    await tick();
    expect(t.statuses()).toEqual(['done', 'preparing', 'preparing']);
    t.calls[1]!.reject(new EngineError({ code: 'gone', message: 'm', detail: '' }));
    t.calls[2]!.reject(new Error('bug'));
    await tick();
    expect(t.queue.list().map((j) => j.error?.code)).toEqual([undefined, 'gone', 'internal']);
    expect(t.onIdle).toHaveBeenCalledOnce();
  });
  it('pauses, resumes and removes at any stage', async () => {
    const t = setup(1);
    t.queue.add([request, request]);
    const [a, b] = t.queue.list().map((j) => j.id) as [string, string];
    await t.queue.pause(b);
    await t.queue.pause(a);
    expect(t.statuses()).toEqual(['paused', 'paused']);
    t.queue.resume(a);
    t.queue.resume(a);
    await tick();
    expect(t.calls).toHaveLength(2);
    await t.queue.remove(a);
    expect(t.queue.list().map((j) => j.id)).toEqual([b]);
    expect(t.cleanup).toHaveBeenCalledOnce();
  });
  it('ignores late progress after a pause', async () => {
    const t = setup(1);
    t.queue.add([request]);
    const id = t.queue.list()[0]!.id;
    const paused = t.queue.pause(id);
    t.calls[0]!.hooks.onStatus('downloading');
    await paused;
    expect(t.statuses()).toEqual(['paused']);
  });
  it('brings interrupted downloads back as paused and drops damaged records', () => {
    const t = setup(0);
    const job = { id: 'a', request, outputDir: 'C:\\o', status: 'downloading', progress: {} };
    t.queue.restore([job, { ...job, id: '../../evil' }, null, { id: 'b' }]);
    expect(t.statuses()).toEqual(['paused']);
    t.queue.restore('nonsense');
  });
});

describe('progress', () => {
  it('counts video and audio as one rising bar', () => {
    const p = new ProgressTracker(null);
    p.plan({ single: { format_id: '1+2' }, parts: [{ format_id: '1', filesize: 90 }, { format_id: '2', filesize_approx: 10 }] });
    expect(p.update({ downloaded_bytes: 45, total_bytes: 90, speed: 5 }, '1')).toMatchObject({ fraction: 0.45, eta: 11 });
    expect(p.update({ status: 'finished', downloaded_bytes: 90, total_bytes: 90 }, '1').fraction).toBe(0.9);
    expect(p.update({ downloaded_bytes: 5, total_bytes_estimate: 40 }, '2').fraction).toBe(0.9);
    expect(p.update({ status: 'finished', downloaded_bytes: 12 }, '2').fraction).toBe(1);
  });
  it('stays undetermined when no size is known', () => {
    expect(new ProgressTracker(null).update({ downloaded_bytes: 5 }, null).fraction).toBeNull();
  });
});

describe('command line safety', () => {
  it('puts the link after -- and never lets ids change the selector', () => {
    const args = downloadArgs(request, defaultSettings('C:\\o'));
    expect(args.slice(-2)).toEqual(['--', 'https://youtu.be/a']);
    expect(formatArgs({ kind: 'video', container: 'mkv', video: 'a/b', audio: null, maxRes: null })[1]).toBe('bv*+ba/b');
  });
  it('rejects malformed requests from the window', () => {
    expect(parseRequest({ ...request, url: '--exec calc' })).toBeNull();
    expect(parseRequest({ ...request, selection: { kind: 'exact', video: '1,all', audio: null } })).toBeNull();
    expect(parseRequest({ ...request, selection: { kind: 'video', container: 'exe' } })).toBeNull();
    expect(parseRequest({ ...request, extras: { subtitles: ['en', '--x y', 5] } })!.extras.subtitles).toEqual(['en']);
    expect(parseRequest(null)).toBeNull();
  });
  it('rejects bad settings one by one', () => {
    const r = applySettings(defaultSettings('C:\\o'), { proxy: 'nope', concurrent: 99, theme: 'dark', outputDir: 'relative', junk: 1, __proto__: { x: 1 } });
    expect(r.rejected.sort()).toEqual(['concurrent', 'outputDir', 'proxy']);
    expect(r.settings.theme).toBe('dark');
    expect('junk' in r.settings).toBe(false);
  });
});
