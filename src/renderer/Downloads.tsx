import { memo } from 'preact/compat';
import { useState } from 'preact/hooks';
import { formatBytes, formatEta, smallThumbnail } from '../shared/text';
import type { Job } from '../shared/types';
import { CloseIcon, FolderIcon, PauseIcon, PlayIcon, ResumeIcon, RetryIcon } from './icons';

/** Enough to scroll through at once. A 2,000-video playlist would otherwise be drawn in full. */
const FIRST = 60;

export function Downloads({ jobs }: { jobs: Job[] }) {
  // Newest first, but anything unfinished stays above what's done.
  const waiting = jobs.filter((j) => j.status !== 'done');
  const done = jobs.filter((j) => j.status === 'done').reverse();
  const [all, setAll] = useState(false);
  const list = [...waiting, ...done];
  const shown = all ? list : list.slice(0, FIRST);
  return (
    <aside class="downloads" aria-labelledby="downloads-title">
      <header>
        <h2 id="downloads-title">Downloads</h2>
        {done.length > 0 && <button type="button" class="text-button" onClick={() => void window.spool.clearFinished()}>Clear finished</button>}
      </header>
      {jobs.length === 0 ? <p class="downloads-empty">Files you download appear here.</p> : (
        <ul>
          {shown.map((j) => <Item key={j.id} job={j} />)}
          {shown.length < list.length && <li class="more"><button type="button" class="text-button" onClick={() => setAll(true)}>Show {list.length - shown.length} more</button></li>}
        </ul>
      )}
    </aside>
  );
}

function statusText(job: Job): string {
  const p = job.progress;
  switch (job.status) {
    case 'queued': return 'Waiting to start';
    case 'preparing': return p.downloaded ? 'Reconnecting' : 'Getting ready';
    case 'processing': return p.step ?? 'Finishing';
    case 'paused': return p.fraction ? `Paused at ${Math.floor(p.fraction * 100)}%` : 'Paused';
    case 'downloading': {
      const amount = p.total ? `${formatBytes(p.downloaded)} of ${formatBytes(p.total)}` : formatBytes(p.downloaded);
      return [amount, p.speed ? `${formatBytes(p.speed)}/s` : '', formatEta(p.eta)].filter(Boolean).join(', ');
    }
    case 'done': return `${job.result?.actual ?? ''}, ${formatBytes(job.result?.bytes)}`;
    case 'failed': return '';
  }
}

const Item = memo(function Item({ job }: { job: Job }) {
  const [missing, setMissing] = useState(false);
  const [noPicture, setNoPicture] = useState(false);
  const { id, request, status, error, result, progress } = job;
  const running = status === 'preparing' || status === 'downloading' || status === 'processing';
  const act = async (fn: (id: string) => Promise<boolean>) => setMissing(!(await fn(id)));
  const titleId = `job-${id}`;
  return (
    <li class={`job ${status}`}>
      <div class="job-top">
        {request.thumbnail && !noPicture ? <img src={smallThumbnail(request.thumbnail)} alt="" loading="lazy" referrerpolicy="no-referrer" onError={() => setNoPicture(true)} /> : <span class="job-blank" />}
        <div class="job-text">
          <h3 id={titleId} title={request.title}>{request.title}</h3>
          <p>{status === 'done' ? statusText(job) : request.label}</p>
        </div>
      </div>
      {(running || (status === 'paused' && progress.fraction)) && (
        <progress aria-labelledby={titleId} class={status} {...(progress.fraction !== null && status !== 'processing' ? { value: progress.fraction, max: 1 } : {})} />
      )}
      {error && status === 'failed' && <p class="job-error" role="alert">{error.message}</p>}
      {result?.notes.map((n) => <p class="job-note" key={n}>{n}</p>)}
      {missing && <p class="job-note" role="alert">The file isn’t there any more. It may have been moved or deleted.</p>}
      <div class="job-bottom">
        <span class="job-status">{status === 'done' ? '' : statusText(job)}</span>
        <div class="job-actions">
          {(running || status === 'queued') && <Action label="Pause" onClick={() => window.spool.pause(id)}><PauseIcon /></Action>}
          {status === 'paused' && <Action label="Resume" onClick={() => window.spool.resume(id)}><ResumeIcon /></Action>}
          {status === 'failed' && (
            <>
              {error?.detail && <CopyButton text={`${error.message}\n${request.url}\n\n${error.detail}`} />}
              <Action label="Try again" onClick={() => window.spool.resume(id)}><RetryIcon /></Action>
            </>
          )}
          {status === 'done' && (
            <>
              <Action label="Open file" onClick={() => act(window.spool.open)}><PlayIcon /></Action>
              <Action label="Show in folder" onClick={() => act(window.spool.reveal)}><FolderIcon /></Action>
            </>
          )}
          <Action label={status === 'done' ? 'Remove from list' : 'Cancel download'} onClick={() => window.spool.remove(id)}><CloseIcon /></Action>
        </div>
      </div>
    </li>
  );
});

function Action({ label, onClick, children }: { label: string; onClick: () => Promise<unknown>; children: preact.ComponentChildren }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" class="icon-button small" aria-label={label} title={label} disabled={busy} onClick={() => { setBusy(true); void onClick().finally(() => setBusy(false)); }}>
      {children}
    </button>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" class="text-button" onClick={() => void window.spool.copyText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>
      {copied ? 'Copied' : 'Copy details'}
    </button>
  );
}
