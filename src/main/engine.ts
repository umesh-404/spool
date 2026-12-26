import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { promisify } from 'node:util';
import { classifyError, held } from '../shared/errors';
import { codecName, parseInfo, PLAYLIST_LIMIT, qualityLabel } from '../shared/formats';
import { safeName } from '../shared/text';
import type { Job, JobError, JobProgress, JobResult, MediaInfo, Settings } from '../shared/types';
import { analyzeArgs, commonArgs, downloadArgs, MARK, type EnginePaths } from './args';

const run = promisify(execFile);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class EngineError extends Error {
  constructor(readonly info: JobError) {
    super(info.message);
  }
}
export class Cancelled extends Error {}

const fail = (code: string, message: string, detail = '') => new EngineError({ code, message, detail });

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Stops yt-dlp and everything it started (its own child process, ffmpeg, Deno). */
function killTree(pid: number): Promise<void> {
  if (process.platform !== 'win32') {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
    return Promise.resolve();
  }
  const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  return run(taskkill, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }).then(
    () => {},
    () => {},
  );
}

export type Connection = 'online' | 'offline' | 'held';

/** Runs when yt-dlp has said nothing for a while. Returns false to stop waiting. */
interface Patience {
  after: number;
  worthWaiting: () => Promise<boolean>;
}

const MINUTE = 60_000;
/** YouTube's download links last about six hours. */
const INFO_LIFETIME = 3 * 60 * MINUTE;
const REOPEN_LIFETIME = 10 * MINUTE;

interface Known {
  file: string;
  at: number;
  info: MediaInfo;
  access: string;
}

/** Details read with one account or proxy may not work with another. */
const accessKey = (s: Pick<Settings, 'cookies' | 'proxy'>) => JSON.stringify([s.cookies, s.proxy]);

export interface DownloadHooks {
  onStatus(status: 'preparing' | 'downloading' | 'processing'): void;
  onProgress(p: JobProgress): void;
}

const SIDECAR = /^media\..+\.(srt|vtt|ass|ttml|lrc)$/i;

const STEPS: Record<string, string> = {
  Merger: 'Merging video and audio',
  VideoRemuxer: 'Changing file type',
  ExtractAudio: 'Saving audio',
  Metadata: 'Adding details',
  EmbedThumbnail: 'Adding cover image',
  ThumbnailsConvertor: 'Adding cover image',
  EmbedSubtitle: 'Adding subtitles',
  SubtitlesConvertor: 'Adding subtitles',
  SponsorBlock: 'Finding sponsor segments',
  ModifyChapters: 'Cutting sponsor segments',
};

export class Engine {
  private known = new Map<string, Known>();

  constructor(readonly paths: EnginePaths) {}

  private recall(url: string, settings: Settings, maxAge: number): Known | null {
    const k = this.known.get(url);
    return k && Date.now() - k.at < maxAge && k.access === accessKey(settings) && existsSync(k.file) ? k : null;
  }

  private async remember(url: string, json: string, info: MediaInfo, settings: Settings): Promise<void> {
    const folder = path.join(this.paths.scratchDir, 'info');
    const file = path.join(folder, `${createHash('sha1').update(url).digest('hex')}.json`);
    await mkdir(folder, { recursive: true });
    await writeFile(file, json);
    const entry: Known = { file, at: Date.now(), info, access: accessKey(settings) };
    this.known.set(url, entry);
    this.known.set(info.url, entry);
    for (const [key, k] of this.known) if (Date.now() - k.at > INFO_LIFETIME) this.known.delete(key);
  }

  private patience(after: number, settings: Settings, skip: () => boolean = () => false): Patience {
    return { after, worthWaiting: async () => skip() || (await this.probe(this.paths.ytdlp, settings.proxy).result) !== 'held' };
  }

  private async exec(args: string[], opts: { cwd: string; signal: AbortSignal; onLine?: (line: string) => void; keepStdout?: boolean; patience?: Patience }): Promise<RunResult> {
    if (opts.signal.aborted) throw new Cancelled();
    if (!existsSync(this.paths.ytdlp)) throw fail('missing', 'The download engine is missing. An antivirus may have removed it. Reinstall Spool to restore it.', this.paths.ytdlp);
    await mkdir(this.paths.scratchDir, { recursive: true });
    // Anything a stopped run leaves in TEMP would pile up there, so give each run a folder we can delete.
    const temp = await mkdtemp(path.join(this.paths.scratchDir, 'run-'));
    try {
      return await new Promise<RunResult>((resolve, reject) => {
        const child = spawn(this.paths.ytdlp, args, {
          cwd: opts.cwd,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, TEMP: temp, TMP: temp, PYTHONIOENCODING: 'utf-8', DENO_NO_UPDATE_CHECK: '1', DENO_DIR: path.join(this.paths.cacheDir, 'deno') },
        });
        let stdout = '';
        let stderr = '';
        let settled = false;
        let quiet: NodeJS.Timeout | undefined;
        const heard = () => {
          clearTimeout(quiet);
          if (!opts.patience || settled) return;
          quiet = setTimeout(async () => {
            if (await opts.patience!.worthWaiting()) return heard();
            if (settled) return;
            finish(() => reject(new EngineError(held(this.paths.ytdlp))));
            if (child.pid) await killTree(child.pid);
            child.stdout.destroy();
            child.stderr.destroy();
            child.unref();
          }, opts.patience.after);
        };
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(quiet);
          opts.signal.removeEventListener('abort', onAbort);
          fn();
        };
        const onAbort = async () => {
          if (child.pid) await killTree(child.pid);
          // A security product can hold a process so that it never exits. Don't let that freeze the app.
          await Promise.race([new Promise((r) => (child.exitCode !== null || child.signalCode ? r(null) : child.once('close', r))), sleep(4000)]);
          child.stdout.destroy();
          child.stderr.destroy();
          child.unref();
          finish(() => reject(new Cancelled()));
        };
        const lines = (sink: (line: string) => void) => {
          const decoder = new StringDecoder('utf8');
          let rest = '';
          return {
            push: (chunk: Buffer) => {
              rest += decoder.write(chunk);
              const parts = rest.split(/\r\n|\n|\r/);
              rest = parts.pop()!;
              parts.forEach(sink);
            },
            end: () => {
              rest += decoder.end();
              if (rest) sink(rest);
              rest = '';
            },
          };
        };
        const err = lines((line) => {
          if (!line.startsWith('SPOOL-')) stderr = (stderr + line + '\n').slice(-60_000);
          opts.onLine?.(line);
        });
        const outLines = lines((line) => opts.onLine?.(line));
        const chunks: Buffer[] = [];
        child.stdout.on('data', (c: Buffer) => {
          heard();
          if (opts.keepStdout) chunks.push(c);
          else outLines.push(c);
        });
        child.stderr.on('data', (c: Buffer) => {
          heard();
          err.push(c);
        });
        heard();
        child.on('error', (e) =>
          finish(() => reject(fail('missing', 'The download engine couldn’t start. An antivirus may be blocking it.', `${this.paths.ytdlp}\n${e.message}`))),
        );
        child.on('close', (code) => {
          outLines.end();
          err.end();
          stdout = Buffer.concat(chunks).toString('utf8');
          if (!opts.signal.aborted) finish(() => resolve({ code, stdout, stderr }));
        });
        opts.signal.addEventListener('abort', onAbort, { once: true });
      });
    } finally {
      void rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
    }
  }

  /** yt-dlp writes to the cookie file it is given, so it always gets a private copy. */
  private async withCookies<T>(settings: Settings, fn: (args: string[]) => Promise<T>): Promise<T> {
    if (settings.cookies.type !== 'file') return fn(commonArgs(this.paths, settings, null, settings.cookies.type === 'firefox'));
    await mkdir(this.paths.scratchDir, { recursive: true });
    const dir = await mkdtemp(path.join(this.paths.scratchDir, 'cookies-'));
    const copy = path.join(dir, 'cookies.txt');
    try {
      await copyFile(settings.cookies.path, copy).catch((e: Error) => {
        throw fail('cookies', 'The cookies file couldn’t be read. Choose it again in Settings.', e.message);
      });
      return await fn(commonArgs(this.paths, settings, copy, false));
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    }
  }

  /** `trusted` means the connection has already been seen to work, so a long silence is more likely just a long playlist. */
  async analyze(url: string, settings: Settings, signal: AbortSignal, trusted = true): Promise<MediaInfo> {
    const recent = this.recall(url, settings, REOPEN_LIFETIME);
    if (recent) return recent.info;
    await mkdir(this.paths.scratchDir, { recursive: true });
    return this.withCookies(settings, async (common) => {
      const r = await this.exec([...common, ...analyzeArgs(url, PLAYLIST_LIMIT)], { cwd: this.paths.scratchDir, signal, keepStdout: true, patience: this.patience(trusted ? 15_000 : 4_000, settings) });
      let json: Record<string, unknown> | null = null;
      try {
        json = JSON.parse(r.stdout);
      } catch {}
      if (!json) throw new EngineError(classifyError(r.stderr || `yt-dlp exited with code ${r.code}`));
      const info = parseInfo(json, url, limitedFormatsWarning(r.stderr));
      if (info.type === 'playlist' && !info.entries.length) throw fail('empty', 'This playlist has no videos you can open.', r.stderr);
      if (info.type === 'video' && !info.streams.length && info.live === 'no') {
        const cause = classifyError(r.stderr);
        throw new EngineError(cause.code === 'unknown' ? { ...cause, code: 'unsupported', message: 'No downloadable video was found at this link.' } : cause);
      }
      if (info.type === 'playlist' || info.live === 'no') await this.remember(url, r.stdout, info, settings).catch(() => {});
      return info;
    });
  }

  workDir(job: Job): string {
    return path.join(job.outputDir, '.spool', job.id);
  }

  async download(job: Job, settings: Settings, signal: AbortSignal, hooks: DownloadHooks): Promise<JobResult> {
    const work = this.workDir(job);
    try {
      await mkdir(work, { recursive: true });
    } catch (e) {
      throw fail('folder', 'The download folder can’t be written to. Choose a different folder in Settings.', String(e));
    }
    if (process.platform === 'win32') void run('attrib', ['+h', path.dirname(work)], { windowsHide: true }).catch(() => {});
    await this.checkSpace(job, work);

    const politeDelay = (job.request.playlist?.total ?? 0) > 10;
    let known = this.recall(job.request.url, settings, INFO_LIFETIME);
    if (known?.info.type !== 'video') known = null;
    const once = (skipSubtitles: boolean) =>
      this.withCookies(settings, (common) => this.attempt(job, settings, [...common, ...downloadArgs(job.request, settings, { skipSubtitles, politeDelay, infoFile: known?.file })], work, signal, hooks));
    const attempt = async (skipSubtitles: boolean) => {
      try {
        return await once(skipSubtitles);
      } catch (e) {
        // Remembered details can go out of date. Anything they might have caused gets one fresh try.
        if (!known || !(e instanceof EngineError) || !['forbidden', 'format', 'gone', 'unknown'].includes(e.info.code)) throw e;
        this.known.delete(job.request.url);
        known = null;
        return once(skipSubtitles);
      }
    };

    const notes: string[] = [];
    let file: string;
    try {
      file = await attempt(false);
    } catch (e) {
      // Subtitle servers rate-limit far more than video servers. Losing captions shouldn't cost the video.
      if (!(e instanceof EngineError) || !job.request.extras.subtitles.length || !/subtitle/i.test(e.info.detail)) throw e;
      file = await attempt(true);
      notes.push('Saved without subtitles, because the site refused them.');
    }
    if (signal.aborted) throw new Cancelled();
    hooks.onStatus('processing');
    hooks.onProgress({ fraction: null, downloaded: 0, total: null, speed: null, eta: null, step: 'Checking the file' });
    const measured = await this.measure(file);
    const wanted = job.request.selection;
    if (wanted.kind === 'video' && wanted.video && wanted.maxRes && measured.res && measured.res < wanted.maxRes * 0.7) {
      notes.push(`The site only delivered ${measured.res}p this time.`);
    }
    const subtitles = job.request.extras.subtitles.length;
    if (subtitles && !notes.length && wanted.kind !== 'audio') {
      const found = job.request.extras.subtitleMode === 'embed' && wanted.kind === 'video' ? measured.subtitles : (await readdir(work)).filter((f) => SIDECAR.test(f)).length;
      if (found < subtitles) notes.push(found ? `Only ${found} of ${subtitles} subtitle languages could be saved.` : 'Saved without subtitles, because the site didn’t provide them.');
    }
    const saved = await this.publish(job, settings, file, work, measured.quality);
    return { path: saved, bytes: (await stat(saved)).size, actual: measured.text, notes };
  }

  private async attempt(job: Job, settings: Settings, args: string[], work: string, signal: AbortSignal, hooks: DownloadHooks): Promise<string> {
    const tracker = new ProgressTracker(job.request.expectedBytes);
    let file: string | null = null;
    // Joining or converting a large file is silent for minutes and needs no internet.
    let processing = false;
    hooks.onStatus('preparing');
    const r = await this.exec(args, {
      cwd: work,
      signal,
      patience: this.patience(40_000, settings, () => processing),
      onLine: (line) => {
        try {
          if (line.startsWith(MARK.plan)) tracker.plan(JSON.parse(line.slice(MARK.plan.length)));
          else if (line.startsWith(MARK.file)) file = JSON.parse(line.slice(MARK.file.length));
          else if (line.startsWith(MARK.progress)) {
            const body = line.slice(MARK.progress.length);
            const split = body.lastIndexOf('} ') + 1;
            processing = false;
            hooks.onStatus('downloading');
            hooks.onProgress(tracker.update(JSON.parse(body.slice(0, split)), JSON.parse(body.slice(split + 1))));
          } else if (line.startsWith(MARK.step)) {
            const p = JSON.parse(line.slice(MARK.step.length));
            const step = STEPS[p.postprocessor];
            processing = p.status === 'started';
            if (p.status === 'started' && step) {
              hooks.onStatus('processing');
              hooks.onProgress({ ...tracker.last, fraction: null, speed: null, eta: null, step });
            }
          }
        } catch {
          // A garbled status line only affects the progress display.
        }
      },
    });
    if (r.code !== 0 || !file) throw new EngineError(classifyError(`${r.stderr}\nyt-dlp exited with code ${r.code}`));
    const full = path.resolve(work, file);
    if (!existsSync(full)) throw fail('vanished', 'The finished file disappeared. An antivirus may have removed it.', full);
    return full;
  }

  private async checkSpace(job: Job, dir: string): Promise<void> {
    const expected = job.request.expectedBytes;
    if (!expected) return;
    const fs = await statfs(dir).catch(() => null);
    if (!fs) return;
    const free = fs.bavail * fs.bsize;
    // Merging needs room for the separate streams and the finished file at the same time.
    const needed = expected * (job.request.selection.kind === 'audio' ? 1.5 : 2.1);
    if (free < needed) throw fail('disk-full', 'There isn’t enough free space on this drive. Free some up, or choose another folder in Settings.', `Needs about ${Math.ceil(needed / 1e6)} MB, ${Math.floor(free / 1e6)} MB free`);
  }

  private async measure(file: string): Promise<{ res: number | null; quality: string; text: string; subtitles: number }> {
    let data: { streams?: Record<string, any>[]; format?: Record<string, any> };
    try {
      const { stdout } = await run(
        path.join(this.paths.ffmpegDir, 'ffprobe.exe'),
        ['-v', 'error', '-of', 'json', '-show_entries', 'stream=codec_type,codec_name,width,height,avg_frame_rate,color_transfer,sample_rate,bit_rate:stream_disposition=attached_pic:format=bit_rate', file],
        { windowsHide: true, timeout: 60_000, maxBuffer: 1 << 24 },
      );
      data = JSON.parse(stdout);
    } catch (e) {
      throw fail('damaged', 'The finished file couldn’t be read back, so it may be damaged. Try again.', String(e));
    }
    const streams = data.streams ?? [];
    const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic && !/^(mjpeg|png)$/.test(s.codec_name));
    const a = streams.find((s) => s.codec_type === 'audio');
    if (!v && !a) throw fail('damaged', 'The finished file has no video or audio in it. Try again.', JSON.stringify(data).slice(0, 500));
    const res = v ? Math.min(v.width, v.height) : null;
    const subtitles = streams.filter((s) => s.codec_type === 'subtitle').length;
    if (!v) {
      const kbps = Math.round(Number(a!.bit_rate ?? data.format?.bit_rate) / 1000);
      return { res, subtitles, quality: '', text: [codecName(a!.codec_name), kbps ? `${kbps} kbps` : ''].filter(Boolean).join(', ') };
    }
    const [n, d] = String(v.avg_frame_rate).split('/').map(Number);
    const fps = n && d ? n / d : null;
    const hdr = ['smpte2084', 'arib-std-b67'].includes(v.color_transfer) ? 'HDR' : null;
    const label = qualityLabel({ res, fps, hdr });
    return {
      res,
      subtitles,
      quality: label,
      text: [`${v.width}×${v.height}${fps && fps > 30.5 ? ` at ${Math.round(fps)} fps` : ''}${hdr ? ' HDR' : ''}`, codecName(v.codec_name), a ? codecName(a.codec_name) : 'no sound'].join(', '),
    };
  }

  /** Moves the finished file, and any subtitle files, into place without ever replacing something already there. */
  private async publish(job: Job, settings: Settings, file: string, work: string, measuredQuality: string): Promise<string> {
    const { request } = job;
    let dir = job.outputDir;
    if (request.playlist?.folder) dir = path.join(dir, safeName(request.playlist.title, 80));
    await mkdir(dir, { recursive: true });
    const ext = path.extname(file);
    const sel = request.selection;
    // Prefer the site's own name for the quality; an ultrawide 2160p film measures as 1600 lines.
    const quality = sel.kind === 'video' && sel.video ? (request.label.split(',')[0] ?? '') : measuredQuality;
    const number = request.playlist?.numbered ? `${String(request.playlist.index).padStart(String(request.playlist.total).length, '0')} - ` : '';
    const suffix = settings.naming === 'title-quality' && quality ? ` [${quality}]` : '';
    // Classic Windows programs can't open paths longer than 259 characters.
    const room = Math.max(24, Math.min(150, 250 - dir.length - number.length - suffix.length - 16));
    const title = settings.naming === 'channel-title' && request.channel ? `${request.channel} - ${request.title}` : request.title;
    const base = `${number}${safeName(title, room)}${suffix}`;

    const embedded = request.extras.subtitleMode === 'embed' && sel.kind === 'video';
    const sidecars = embedded ? [] : (await readdir(work)).filter((f) => SIDECAR.test(f));
    for (let i = 1; i < 1000; i++) {
      const name = i === 1 ? base : `${base} (${i})`;
      const target = path.join(dir, name + ext);
      if (existsSync(target)) continue;
      await moveFile(file, target);
      for (const s of sidecars) await moveFile(path.join(work, s), path.join(dir, name + s.slice('media'.length))).catch(() => {});
      await this.cleanup(job);
      return target;
    }
    throw fail('folder', 'There are too many files with this name in the folder.', base);
  }

  async cleanup(job: Job): Promise<void> {
    const work = this.workDir(job);
    await rm(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(() => {});
    // Goes only when empty, so other downloads in progress are safe.
    const parent = path.dirname(work);
    if ((await readdir(parent).catch(() => ['?'])).length === 0) await rm(parent, { recursive: true, force: true }).catch(() => {});
  }

  /** Clears leftovers from runs that were cut short. Call only when nothing is running. */
  async clearScratch(): Promise<void> {
    await rm(this.paths.scratchDir, { recursive: true, force: true }).catch(() => {});
  }

  /**
   * Checks that a yt-dlp build can get online. Some security products hold a new program's traffic without a word:
   * the program freezes past its own time limits and may not even be possible to close. `closed` tells when it has.
   */
  probe(exe: string, proxy: string): { result: Promise<Connection>; closed: Promise<void> } {
    const args = ['--ignore-config', '--no-plugin-dirs', '-v', '--socket-timeout', '6', '--retries', '0', '--extractor-retries', '0', '--simulate', '--use-extractors', 'generic'];
    if (proxy) args.push('--proxy', proxy);
    const child = spawn(exe, [...args, '--', 'https://www.youtube.com/robots.txt'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let output = '';
    let giveUp: NodeJS.Timeout;
    const result = new Promise<Connection>((resolve) => {
      const tooLong = () => {
        resolve('held');
        child.kill();
      };
      // Antivirus scanning can delay the very first start a lot, so the clock restarts once the program speaks.
      giveUp = setTimeout(tooLong, 40_000);
      child.stderr.once('data', () => {
        clearTimeout(giveUp);
        giveUp = setTimeout(tooLong, 10_000);
      });
      child.stderr.on('data', (d: Buffer) => (output = (output + d).slice(-8000)));
      child.once('error', () => resolve('offline'));
      // Reaching the site ends in "unsupported URL", because it isn't a video. Only a failure to connect means offline.
      child.once('close', (code) => resolve(code === 0 || (/^ERROR:/m.test(output) && !['offline', 'proxy'].includes(classifyError(output).code)) ? 'online' : 'offline'));
    });
    const closed = new Promise<void>((r) => child.once('close', () => r()).once('error', () => r()));
    void result.then(() => clearTimeout(giveUp));
    child.unref();
    return { result, closed };
  }

  /** Runs a yt-dlp build to prove it works. Returns its version, or null if it won't start. */
  async version(exe = this.paths.ytdlp): Promise<string | null> {
    try {
      const { stdout } = await run(exe, ['--ignore-config', '--version'], { windowsHide: true, timeout: 45_000 });
      return /^\d{4}\.\d{2}\.\d{2}/.test(stdout) ? stdout.trim() : null;
    } catch {
      return null;
    }
  }
}

function limitedFormatsWarning(stderr: string): string | null {
  if (/No supported JavaScript runtime|challenge solving failed|n challenge/i.test(stderr)) {
    return 'Some qualities may be missing, because part of YouTube’s player couldn’t be read. Updating the download engine in Settings usually fixes this.';
  }
  return null;
}

async function moveFile(from: string, to: string): Promise<void> {
  // Antivirus and search indexing briefly lock new files, so a refused move is worth repeating.
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EXDEV') {
        await copyFile(from, to);
        await unlink(from);
        return;
      }
      if (attempt >= 12 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) throw fail('folder', 'The finished file couldn’t be moved into the download folder.', String(e));
      await sleep(250 + attempt * 100);
    }
  }
}

interface RawProgress {
  status?: string;
  downloaded_bytes?: number | null;
  total_bytes?: number | null;
  total_bytes_estimate?: number | null;
  speed?: number | null;
  eta?: number | null;
}
interface Planned {
  format_id?: string;
  filesize?: number | null;
  filesize_approx?: number | null;
}

/** Combines the separate video and audio transfers into one steadily rising figure. */
export class ProgressTracker {
  private parts = new Map<string, { done: number; total: number | null }>();
  last: JobProgress = { fraction: null, downloaded: 0, total: null, speed: null, eta: null, step: null };

  constructor(private readonly expected: number | null) {}

  plan(p: { single: Planned; parts: Planned[] | string }): void {
    this.parts.clear();
    for (const f of Array.isArray(p.parts) && p.parts.length ? p.parts : [p.single]) {
      if (f.format_id) this.parts.set(f.format_id, { done: 0, total: f.filesize ?? f.filesize_approx ?? null });
    }
  }

  update(p: RawProgress, formatId: string | null): JobProgress {
    const key = formatId ?? '';
    const part = this.parts.get(key) ?? { done: 0, total: null };
    part.done = p.downloaded_bytes ?? part.done;
    part.total = p.total_bytes ?? p.total_bytes_estimate ?? part.total;
    if (p.status === 'finished') part.total = part.done = Math.max(part.done, p.total_bytes ?? 0);
    this.parts.set(key, part);

    const all = [...this.parts.values()];
    const downloaded = all.reduce((n, x) => n + x.done, 0);
    const known = all.every((x) => x.total);
    const total = known ? all.reduce((n, x) => n + Math.max(x.total!, x.done), 0) : this.expected && this.expected > downloaded ? this.expected : null;
    const speed = p.speed ?? null;
    const raw = total ? Math.min(1, downloaded / total) : null;
    // Estimates move around while downloading; never let the bar run backwards.
    const fraction = raw === null ? this.last.fraction : Math.max(raw, this.last.fraction ?? 0);
    this.last = { fraction, downloaded, total, speed, eta: total && speed ? (total - downloaded) / speed : null, step: null };
    return this.last;
  }
}
