import { randomUUID } from 'node:crypto';
import type { Job, JobError, JobProgress, JobRequest, JobResult, Settings } from '../shared/types';
import { Cancelled, EngineError, type DownloadHooks } from './engine';

export interface Downloader {
  download(job: Job, settings: Settings, signal: AbortSignal, hooks: DownloadHooks): Promise<JobResult>;
  cleanup(job: Job): Promise<void>;
}

interface QueueOptions {
  engine: Downloader;
  settings: () => Settings;
  /** The list itself changed: jobs were added, removed or restored. */
  onChange: (jobs: Job[]) => void;
  /** One job moved on. `saved` is false for progress alone, which isn't worth writing to disk each time. */
  onPatch?: (job: Job, saved: boolean) => void;
  /** Turns a generic failure into a more precise one, e.g. by checking whether the internet works at all. */
  diagnose?: (error: JobError, job: Job) => Promise<JobError>;
  onIdle?: (finished: Job[]) => void;
}

const EMPTY: JobProgress = { fraction: null, downloaded: 0, total: null, speed: null, eta: null, step: null };
const ACTIVE = new Set<Job['status']>(['preparing', 'downloading', 'processing']);

interface Running {
  controller: AbortController;
  finished: Promise<void>;
  intent: 'pause' | 'remove' | null;
}

export class Queue {
  private jobs: Job[] = [];
  private running = new Map<string, Running>();
  private held = false;
  private batch: Job[] = [];

  constructor(private readonly opts: QueueOptions) {}

  /** Anything that was mid-download when the app closed comes back paused, ready to continue. */
  restore(saved: unknown): void {
    if (!Array.isArray(saved)) return;
    this.jobs = saved
      .filter((j): j is Job => !!j && typeof j.id === 'string' && /^[\w-]+$/.test(j.id) && !!j.request?.url && !!j.request.selection && typeof j.outputDir === 'string' && !!j.status)
      .map((j) => (ACTIVE.has(j.status) ? { ...j, status: 'paused', progress: { ...EMPTY, ...j.progress, speed: null, eta: null, step: null } } : j));
    this.changed();
  }

  list(): Job[] {
    return this.jobs;
  }
  get(id: string): Job | undefined {
    return this.jobs.find((j) => j.id === id);
  }
  get activeCount(): number {
    return this.running.size;
  }
  get pendingCount(): number {
    return this.jobs.filter((j) => j.status === 'queued').length + this.running.size;
  }

  add(requests: JobRequest[]): number {
    const { outputDir } = this.opts.settings();
    this.jobs.push(
      ...requests.map((request): Job => ({ id: randomUUID(), request, outputDir, status: 'queued', progress: EMPTY, error: null, result: null, addedAt: Date.now() })),
    );
    this.changed();
    this.pump();
    return requests.length;
  }

  async pause(id: string): Promise<void> {
    const job = this.get(id);
    if (!job) return;
    if (job.status === 'queued') this.update(id, { status: 'paused' });
    else await this.stop(id, 'pause');
  }

  resume(id: string): void {
    const job = this.get(id);
    if (!job || (job.status !== 'paused' && job.status !== 'failed') || this.running.has(id)) return;
    this.update(id, { status: 'queued', error: null });
    this.pump();
  }

  async remove(id: string): Promise<void> {
    const job = this.get(id);
    if (!job) return;
    await this.stop(id, 'remove');
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.batch = this.batch.filter((j) => j.id !== id);
    this.changed();
    if (job.status !== 'done') await this.opts.engine.cleanup(job);
    this.pump();
  }

  clearFinished(): void {
    this.jobs = this.jobs.filter((j) => j.status !== 'done');
    this.changed();
  }

  /** Lets current downloads finish but starts nothing new, e.g. while the engine is being replaced. */
  hold(): void {
    this.held = true;
  }
  release(): void {
    this.held = false;
    this.pump();
  }

  async pauseAll(): Promise<void> {
    this.held = true;
    await Promise.all([...this.running.keys()].map((id) => this.stop(id, 'pause')));
  }

  pump(): void {
    if (this.held) return;
    for (const job of this.jobs) {
      if (this.running.size >= this.opts.settings().concurrent) return;
      if (job.status === 'queued' && !this.running.has(job.id)) this.start(job);
    }
  }

  private async stop(id: string, intent: 'pause' | 'remove'): Promise<void> {
    const r = this.running.get(id);
    if (!r) return;
    r.intent = intent;
    r.controller.abort();
    await r.finished;
  }

  private start(job: Job): void {
    const running: Running = { controller: new AbortController(), finished: Promise.resolve(), intent: null };
    this.running.set(job.id, running);
    this.update(job.id, { status: 'preparing', error: null });
    running.finished = this.run(job.id, running).finally(() => {
      this.running.delete(job.id);
      this.pump();
      if (!this.pendingCount && this.batch.length) {
        this.opts.onIdle?.(this.batch);
        this.batch = [];
      }
    });
  }

  private async run(id: string, running: Running): Promise<void> {
    const live = () => !running.controller.signal.aborted;
    try {
      const result = await this.opts.engine.download(this.get(id)!, this.opts.settings(), running.controller.signal, {
        onStatus: (status) => live() && this.get(id)?.status !== status && this.update(id, { status }),
        onProgress: (progress) => live() && this.update(id, { progress }),
      });
      // The file is already in place, so a pause that arrived this late has nothing left to pause.
      this.update(id, { status: 'done', result, progress: { ...EMPTY, fraction: 1 } });
      const job = this.get(id);
      if (job) this.batch.push(job);
    } catch (e) {
      if (e instanceof Cancelled || !live()) {
        if (running.intent !== 'remove') this.update(id, { status: 'paused', progress: { ...this.get(id)!.progress, speed: null, eta: null, step: null } });
        return;
      }
      let error: JobError = e instanceof EngineError ? e.info : { code: 'internal', message: 'Something went wrong inside Spool.', detail: String((e as Error)?.stack ?? e) };
      error = (await this.opts.diagnose?.(error, this.get(id)!).catch(() => error)) ?? error;
      this.update(id, { status: 'failed', error });
    }
  }

  private update(id: string, patch: Partial<Job>): void {
    const i = this.jobs.findIndex((j) => j.id === id);
    if (i < 0) return;
    const job = { ...this.jobs[i]!, ...patch };
    this.jobs[i] = job;
    this.opts.onPatch?.(job, Object.keys(patch).some((k) => k !== 'progress'));
  }

  private changed(): void {
    this.opts.onChange(this.jobs);
  }
}
