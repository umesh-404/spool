import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { normalizeUrl, youtubeId } from '../shared/text';
import type { EngineStatus, Job, JobError, JobPatch, JobRequest, MediaInfo, Preview, Settings } from '../shared/types';
import { Downloads } from './Downloads';
import { Mark, SettingsIcon } from './icons';
import { PlaylistView } from './PlaylistView';
import { SettingsDialog } from './SettingsDialog';
import { VideoView } from './VideoView';

type View = { state: 'empty' } | { state: 'loading'; url: string } | { state: 'error'; url: string; error: JobError } | { state: 'ready'; info: MediaInfo };

export function App() {
  const [url, setUrl] = useState('');
  const [view, setView] = useState<View>({ state: 'empty' });
  const [jobs, setJobs] = useState<Job[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [engine, setEngine] = useState<EngineStatus>({ version: null, updating: false, message: null, online: null });
  const [announcement, setAnnouncement] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);

  useEffect(() => {
    void window.spool.getSettings().then(setSettings);
    void window.spool.getJobs().then(setJobs);
    void window.spool.engineStatus().then(setEngine);
    const stop = [window.spool.onJobs(setJobs), window.spool.onJobPatches((p) => setJobs((all) => applyPatches(all, p))), window.spool.onEngine(setEngine)];
    return () => stop.forEach((f) => f());
  }, []);

  const read = useCallback(async (text: string) => {
    const link = normalizeUrl(text);
    const mine = ++request.current;
    if (!link) {
      const message = text.trim() ? 'That doesn’t look like a link. Copy the address of a video or playlist and paste it here.' : 'Paste a link first.';
      setView({ state: 'error', url: text, error: { code: 'link', message, detail: '' } });
      input.current?.focus();
      return;
    }
    setUrl(link);
    setView({ state: 'loading', url: link });
    const result = await window.spool.analyze(link);
    if (mine !== request.current) return;
    if (result.ok) setView({ state: 'ready', info: result.value });
    else if (result.error.code === 'cancelled') setView({ state: 'empty' });
    else setView({ state: 'error', url: link, error: result.error });
  }, []);

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input:not([type=checkbox], [type=radio]), textarea');
    const onPaste = (e: ClipboardEvent) => {
      if (typing(e.target) || dialog.current?.open) return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (text.trim()) void read(text);
    };
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const text = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain');
      if (text && !dialog.current?.open) void read(text);
    };
    document.addEventListener('paste', onPaste);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('drop', onDrop);
    };
  }, [read]);

  const cancel = () => {
    request.current++;
    void window.spool.cancelAnalyze();
    setView({ state: 'empty' });
    input.current?.focus();
  };

  const add = async (requests: JobRequest[]): Promise<boolean> => {
    const result = await window.spool.addJobs(requests);
    setAnnouncement(result.ok ? `${result.value === 1 ? 'Added' : `${result.value} videos added`} to downloads` : result.error.message);
    return result.ok;
  };

  if (!settings) return null;
  return (
    <div class="app">
      <header class="bar">
        <h1 class="brand"><Mark />Spool</h1>
        <form
          class="link-form"
          onSubmit={(e) => {
            e.preventDefault();
            void read(input.current!.value);
          }}
        >
          <input
            ref={input}
            type="text"
            inputMode="url"
            aria-label="Video or playlist link"
            placeholder="Paste a video or playlist link"
            value={url}
            onInput={(e) => setUrl(e.currentTarget.value)}
            onFocus={(e) => e.currentTarget.select()}
            onPaste={(e) => {
              // Pasting a whole link into the box is a clear request to open it.
              const text = e.clipboardData?.getData('text/plain') ?? '';
              const box = e.currentTarget;
              const replacesAll = !box.value || (box.selectionStart === 0 && box.selectionEnd === box.value.length);
              if (replacesAll && normalizeUrl(text)) {
                e.preventDefault();
                void read(text);
              }
            }}
            spellcheck={false}
            autocomplete="off"
            autofocus
          />
          <button type="submit" class="button">Show formats</button>
        </form>
        <button type="button" class="icon-button" aria-label="Settings" title="Settings" onClick={() => dialog.current?.showModal()}>
          <SettingsIcon />
        </button>
      </header>

      <main class="work" aria-busy={view.state === 'loading'}>
        {view.state === 'empty' && <Empty held={engine.online === false} />}
        {view.state === 'loading' && <Loading key={view.url} url={view.url} onCancel={cancel} />}
        {view.state === 'error' && <Failure error={view.error} onRetry={() => void read(view.url)} onSettings={() => dialog.current?.showModal()} />}
        {view.state === 'ready' && view.info.type === 'video' && <VideoView key={view.info.url} info={view.info} settings={settings} onAdd={add} onOpenPlaylist={(u) => void read(u)} />}
        {view.state === 'ready' && view.info.type === 'playlist' && <PlaylistView key={view.info.url} info={view.info} settings={settings} onAdd={add} />}
      </main>

      <Downloads jobs={jobs} />
      <SettingsDialog ref={dialog} settings={settings} engine={engine} onChange={setSettings} />
      <p class="visually-hidden" role="status">{announcement}</p>
    </div>
  );
}

/** Replaces only the jobs that changed, so the rest of the list isn't drawn again. */
function applyPatches(jobs: Job[], patches: JobPatch[]): Job[] {
  const byId = new Map(patches.map((p) => [p.id, p]));
  return jobs.map((j) => {
    const p = byId.get(j.id);
    return p ? { ...j, ...p } : j;
  });
}

function Empty({ held }: { held: boolean }) {
  return (
    <section class="empty">
      <div class="empty-frames" aria-hidden="true">
        {[4320, 2160, 1080].map((r) => (
          <span key={r} style={{ width: `${(r / 4320) * 100}%`, height: `${(r / 4320) * 100}%` }}><i>{r}p</i></span>
        ))}
      </div>
      <h2>Paste a link to see every quality it comes in</h2>
      <p>Press Ctrl+V anywhere in this window. Videos, Shorts, playlists and channels all work.</p>
      {held && (
        <div class="notice" role="status">
          <strong>Spool can’t get online yet</strong>
          <p>If your browser works, an antivirus or firewall is probably still checking this new program. Allow yt-dlp.exe there if it asks. If it never asks, restarting Windows may clear it.</p>
        </div>
      )}
    </section>
  );
}

function Loading({ url, onCancel }: { url: string; onCancel: () => void }) {
  const [slow, setSlow] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pictured, setPictured] = useState(false);
  const id = youtubeId(url);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 12_000);
    let current = true;
    if (id) void window.spool.preview(url).then((p) => current && setPreview(p));
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, []);
  return (
    <section class="loading">
      <div class="skeleton">
        <span class="sk-stage">{id && <img src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} alt="" class={pictured ? 'in' : ''} referrerpolicy="no-referrer" onLoad={() => setPictured(true)} />}</span>
        {preview ? (
          <div class="media-title"><h2>{preview.title}</h2>{preview.channel && <p class="meta">{preview.channel}</p>}</div>
        ) : (
          <>
            <span class="sk-line" />
            <span class="sk-line short" />
          </>
        )}
      </div>
      <div class="loading-row">
        <div>
          <p id="reading" role="status">{slow ? 'Still working. Long playlists, and the first link after installing, take longer.' : 'Reading the available formats'}</p>
          <progress aria-labelledby="reading" />
        </div>
        <button type="button" class="button quiet" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}

const SETTINGS_CODES = new Set(['age', 'members', 'private', 'bot', 'cookies', 'proxy', 'forbidden', 'unknown']);

function Failure({ error, onRetry, onSettings }: { error: JobError; onRetry: () => void; onSettings: () => void }) {
  return (
    <section class="failure" role="alert">
      <h2>{error.code === 'link' ? 'No link found' : 'This link couldn’t be opened'}</h2>
      <p>{error.message}</p>
      {error.code !== 'link' && (
        <div class="actions">
          <button type="button" class="button primary" onClick={onRetry}>Try again</button>
          {SETTINGS_CODES.has(error.code) && <button type="button" class="button" onClick={onSettings}>Open settings</button>}
        </div>
      )}
      {error.detail && (
        <details>
          <summary>Technical details</summary>
          <pre>{error.detail}</pre>
          <button type="button" class="button quiet" onClick={() => void window.spool.copyText(error.detail)}>Copy details</button>
        </details>
      )}
    </section>
  );
}
