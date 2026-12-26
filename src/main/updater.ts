import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { EngineStatus, Settings } from '../shared/types';
import type { Engine } from './engine';

const run = promisify(execFile);
const DAY = 24 * 60 * 60 * 1000;
const ASSET = 'yt-dlp_win.zip';
const REPO: Record<Settings['channel'], string> = { stable: 'yt-dlp/yt-dlp', nightly: 'yt-dlp/yt-dlp-nightly-builds' };
const VERSION = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;

interface UpdaterOptions {
  engine: Engine;
  /** Where downloaded versions are kept, one folder each. */
  folder: string;
  /** The copy that shipped with the app. It is never modified, so there is always a working one to go back to. */
  bundled: { version: string; exe: string };
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  onChange: (s: EngineStatus) => void;
}

/** Keeps yt-dlp current. Sites change often, and an old copy is the usual reason downloads stop working. */
export class Updater {
  status: EngineStatus = { version: null, updating: false, message: null, online: null };
  private probing = false;

  constructor(private readonly o: UpdaterOptions) {}

  private set(patch: Partial<EngineStatus>): void {
    this.status = { ...this.status, ...patch };
    this.o.onChange(this.status);
  }

  private exe(version: string): string {
    return path.join(this.o.folder, version, 'yt-dlp.exe');
  }

  /** Marks a downloaded version that has been seen to start and get online. */
  private ready(version: string): string {
    return path.join(this.o.folder, version, 'ready');
  }

  /** Marks a downloaded version the user has moved away from. */
  private retired(version: string): string {
    return path.join(this.o.folder, version, 'retired');
  }

  /** Switches to a downloaded version only if it can get online. Until then the current one keeps working. */
  private async activate(version: string, proxy: string): Promise<boolean> {
    if ((await this.o.engine.probe(this.exe(version), proxy).result) !== 'online') return false;
    await writeFile(this.ready(version), '');
    this.use(version);
    this.set({ online: true });
    return true;
  }

  /** Finishes an update that was waiting to be let through, if there is one. */
  async activatePending(proxy: string): Promise<void> {
    const names = await readdir(this.o.folder).catch(() => []);
    const pending = names.filter((n) => VERSION.test(n) && existsSync(this.exe(n)) && !existsSync(this.ready(n)) && !existsSync(this.retired(n))).sort().at(-1);
    if (pending && pending !== this.status.version) await this.activate(pending, proxy);
  }

  /** Checks the connection now and, while it is held, every few minutes. Never runs two checks at once. */
  async watchConnection(proxy: () => string, every = 180_000): Promise<void> {
    if (this.probing) return;
    this.probing = true;
    for (let i = 0; i < 20; i++) {
      const { result, closed } = this.o.engine.probe(this.o.engine.paths.ytdlp, proxy());
      if ((await result) === 'online') {
        this.set({ online: true });
        break;
      }
      if (this.status.online) break;
      this.set({ online: false });
      const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref());
      await pause(every);
      // A held process can be impossible to close. Wait for it rather than piling up more, but not forever.
      await Promise.race([closed, pause(every * 3)]);
      if (this.status.online) break;
    }
    this.probing = false;
  }

  reportHeld(): void {
    if (this.status.online !== false) this.set({ online: false });
  }

  /** Called when a real link has been read, which settles the question. */
  confirmOnline(): void {
    if (!this.status.online) this.set({ online: true });
  }

  private use(version: string): void {
    this.o.engine.paths.ytdlp = version === this.o.bundled.version ? this.o.bundled.exe : this.exe(version);
    this.set({ version });
  }

  /** Picks the newest version on this computer: the bundled one, or one downloaded since. */
  async choose(): Promise<void> {
    const names = await readdir(this.o.folder).catch(() => []);
    const newest = names.filter((n) => VERSION.test(n) && existsSync(this.exe(n)) && existsSync(this.ready(n)) && !existsSync(this.retired(n))).sort().at(-1);
    this.use(newest && newest > this.o.bundled.version ? newest : this.o.bundled.version);
    // Only now is it certain that no download is still using an older version.
    for (const old of names.filter((n) => n.startsWith('new-') || (VERSION.test(n) && (n < (this.status.version ?? '') || existsSync(this.retired(n)))))) {
      await rm(path.join(this.o.folder, old), { recursive: true, force: true }).catch(() => {});
    }
  }

  async due(): Promise<boolean> {
    const last = Number(await readFile(path.join(this.o.folder, 'last-check.txt'), 'utf8').catch(() => '0'));
    return !(Date.now() - last < DAY);
  }

  async update({ channel, proxy }: Pick<Settings, 'channel' | 'proxy'>): Promise<EngineStatus> {
    if (this.status.updating) return this.status;
    this.set({ updating: true, message: null });
    let message: string;
    try {
      message = await this.fetchLatest(channel, proxy);
      await writeFile(path.join(this.o.folder, 'last-check.txt'), String(Date.now()));
    } catch (e) {
      console.error('Engine update failed', e);
      message = e instanceof UpdateError ? e.message : 'GitHub couldn’t be reached to check for updates.';
    }
    this.set({ updating: false, message });
    return this.status;
  }

  private async get(url: string, timeout: number): Promise<Response> {
    const res = await this.o.fetch(url, { signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'Spool' } });
    if (res.status === 403 || res.status === 429) throw new UpdateError('GitHub is limiting requests from your connection. Try again in an hour.');
    if (!res.ok) throw new UpdateError(`GitHub answered with an error (${res.status}). Try again later.`);
    return res;
  }

  private async fetchLatest(channel: Settings['channel'], proxy: string): Promise<string> {
    await mkdir(this.o.folder, { recursive: true });
    const release = (await (await this.get(`https://api.github.com/repos/${REPO[channel]}/releases/latest`, 20_000)).json()) as { tag_name?: string };
    const version = release.tag_name ?? '';
    if (!VERSION.test(version)) throw new UpdateError('GitHub’s answer couldn’t be understood. Try again later.');
    if (version === this.status.version) return 'You have the latest version.';
    if (version === this.o.bundled.version) {
      // A download may still be running from the version being left, so it is only marked now and deleted at the next start.
      for (const name of await readdir(this.o.folder)) if (VERSION.test(name)) await writeFile(this.retired(name), '');
      this.use(version);
      return `Now using ${version}.`;
    }

    const waiting = `Version ${version} is downloaded, but security software is holding its internet access. Spool will switch to it once it’s let through.`;
    if (existsSync(this.exe(version))) {
      await rm(this.retired(version), { force: true });
      return (await this.activate(version, proxy)) ? `Updated to ${version}.` : waiting;
    }

    const base = `https://github.com/${REPO[channel]}/releases/download/${version}`;
    const sums = await (await this.get(`${base}/SHA2-256SUMS`, 20_000)).text();
    const expected = sums.split('\n').map((l) => l.trim().split(/\s+\*?/)).find(([, name]) => name === ASSET)?.[0];
    if (!expected || !/^[0-9a-f]{64}$/.test(expected)) throw new UpdateError('The update couldn’t be verified, so it wasn’t installed.');
    const archive = Buffer.from(await (await this.get(`${base}/${ASSET}`, 300_000)).arrayBuffer());
    if (createHash('sha256').update(archive).digest('hex') !== expected) throw new UpdateError('The update couldn’t be verified, so it wasn’t installed.');

    const staging = await mkdtemp(path.join(this.o.folder, 'new-'));
    try {
      const zip = path.join(staging, ASSET);
      const unpacked = path.join(staging, 'files');
      await writeFile(zip, archive);
      await mkdir(unpacked);
      await run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', unpacked], { windowsHide: true, timeout: 120_000 });
      if ((await this.o.engine.version(path.join(unpacked, 'yt-dlp.exe'))) !== version) {
        throw new UpdateError('The new version wouldn’t start, so the current one is still in use. An antivirus may be blocking it.');
      }
      await rm(path.join(this.o.folder, version), { recursive: true, force: true });
      // Antivirus often still has the new files open for a moment.
      for (let i = 0; ; i++) {
        try {
          await rename(unpacked, path.join(this.o.folder, version));
          break;
        } catch (e) {
          if (i >= 10) throw new UpdateError('The new version couldn’t be put in place, so the current one is still in use.');
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    } finally {
      await rm(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
    }
    return (await this.activate(version, proxy)) ? `Updated to ${version}.` : waiting;
  }
}

class UpdateError extends Error {}
