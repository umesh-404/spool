import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Engine } from '../../src/main/engine';
import { Updater } from '../../src/main/updater';

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(os.tmpdir(), 'spool-up-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function setup(latest: string, opts: { badSum?: boolean; starts?: boolean; held?: boolean; status?: number } = {}) {
  const src = path.join(dir, 'src');
  mkdirSync(src, { recursive: true });
  writeFileSync(path.join(src, 'yt-dlp.exe'), 'fake');
  const zip = path.join(dir, 'a.zip');
  execFileSync(path.join(process.env.SystemRoot!, 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', src, 'yt-dlp.exe']);
  const bytes = readFileSync(zip);
  const sum = opts.badSum ? 'a'.repeat(64) : createHash('sha256').update(bytes).digest('hex');
  const engine = { paths: { ytdlp: 'bundled.exe' }, version: async () => (opts.starts === false ? null : latest), probe: () => ({ result: Promise.resolve(opts.held ? 'held' : 'online'), closed: Promise.resolve() }) } as unknown as Engine;
  const updater = new Updater({
    engine,
    folder: path.join(dir, 'engine'),
    bundled: { version: '2026.12.12', exe: 'bundled.exe' },
    fetch: async (url) => {
      if (opts.status) return new Response('', { status: opts.status });
      if (url.includes('api.github.com')) return Response.json({ tag_name: latest });
      return new Response(url.endsWith('SUMS') ? `${sum}  yt-dlp_win.zip\n${'b'.repeat(64)}  yt-dlp.exe\n` : new Uint8Array(bytes));
    },
    onChange: () => {},
  });
  return { engine, updater };
}

it('installs a verified newer version, and still uses it after a restart', async () => {
  const { engine, updater } = setup('2026.12.20.101010');
  await updater.choose();
  expect(engine.paths.ytdlp).toBe('bundled.exe');
  expect((await updater.update({ channel: 'nightly', proxy: '' })).message).toBe('Updated to 2026.12.20.101010.');
  const exe = path.join(dir, 'engine', '2026.12.20.101010', 'yt-dlp.exe');
  expect(engine.paths.ytdlp).toBe(exe);
  expect(await updater.due()).toBe(false);
  const next = setup('2026.12.20.101010');
  await next.updater.choose();
  expect(next.engine.paths.ytdlp).toBe(exe);
  expect((await next.updater.update({ channel: 'nightly', proxy: '' })).message).toBe('You have the latest version.');
  const back = setup('2026.12.12');
  await back.updater.choose();
  await back.updater.update({ channel: 'stable', proxy: '' });
  expect(back.engine.paths.ytdlp).toBe('bundled.exe');
  // The version being left may still be downloading something, so it goes at the next start.
  const restarted = setup('2026.12.12');
  await restarted.updater.choose();
  expect(restarted.engine.paths.ytdlp).toBe('bundled.exe');
  expect(readdirSync(path.join(dir, 'engine'))).toEqual(['last-check.txt']);
});

it.each([
  ['a wrong checksum', { badSum: true }, 'couldn’t be verified'],
  ['a version that will not start', { starts: false }, 'wouldn’t start'],
  ['a GitHub rate limit', { status: 403 }, 'limiting requests'],
  ['a GitHub outage', { status: 500 }, 'error (500)'],
])('keeps the working version after %s', async (_name, opts, text) => {
  const { engine, updater } = setup('2027.01.01', opts);
  await updater.choose();
  expect((await updater.update({ channel: 'stable', proxy: '' })).message).toContain(text);
  expect(engine.paths.ytdlp).toBe('bundled.exe');
  expect(updater.status.version).toBe('2026.12.12');
  expect(readdirSync(path.join(dir, 'engine'))).toEqual([]);
});

it('keeps the current version while security software holds the new one, then switches', async () => {
  const held = setup('2027.01.01', { held: true });
  await held.updater.choose();
  expect((await held.updater.update({ channel: 'stable', proxy: '' })).message).toContain('holding its internet access');
  expect(held.engine.paths.ytdlp).toBe('bundled.exe');
  const later = setup('2027.01.01');
  await later.updater.choose();
  expect(later.engine.paths.ytdlp).toBe('bundled.exe');
  await later.updater.activatePending('');
  expect(later.updater.status.version).toBe('2027.01.01');
  expect(later.engine.paths.ytdlp).toContain('2027.01.01');
});

it('reports a held connection and notices when it clears', async () => {
  let online = false;
  const { engine, updater } = setup('2027.01.01');
  engine.probe = () => ({ result: Promise.resolve(online ? 'online' : 'held'), closed: Promise.resolve() });
  const watching = updater.watchConnection(() => '', 20);
  await new Promise((r) => setTimeout(r, 5));
  expect(updater.status.online).toBe(false);
  online = true;
  await watching;
  expect(updater.status.online).toBe(true);
});
