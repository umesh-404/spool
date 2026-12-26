import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, Notification, powerSaveBlocker, protocol, session, shell, type IpcMainInvokeEvent } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { blockedByFirewall } from '../shared/errors';
import { normalizeUrl, youtubeId } from '../shared/text';
import type { Job, JobError, Preview, Result, Settings } from '../shared/types';
import { Cancelled, Engine, EngineError } from './engine';
import { Queue } from './queue';
import { applySettings, defaultSettings } from './settings';
import { JsonFile } from './store';
import { Updater } from './updater';
import { parseRequest } from './validate';

const APP_ORIGIN = 'app://spool';
const rendererDir = path.join(__dirname, 'renderer');

// Tests and portable setups can point the app at a separate profile.
if (process.env.SPOOL_DATA_DIR) app.setPath('userData', path.resolve(process.env.SPOOL_DATA_DIR));
app.setAppUserModelId('app.spool.downloader');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();
else void main();

async function main(): Promise<void> {
  await app.whenReady();
  Menu.setApplicationMenu(null);

  const data = app.getPath('userData');
  const bundledBin = app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(app.getAppPath(), 'vendor', 'bin');
  const engine = new Engine({
    ytdlp: path.join(bundledBin, 'yt-dlp', 'yt-dlp.exe'),
    ffmpegDir: bundledBin,
    deno: path.join(bundledBin, 'deno.exe'),
    cacheDir: path.join(data, 'cache'),
    scratchDir: path.join(data, 'scratch'),
  });

  const settingsFile = new JsonFile<Settings>(path.join(data, 'settings.json'));
  const jobsFile = new JsonFile<Job[]>(path.join(data, 'downloads.json'));
  let settings = applySettings(defaultSettings(path.join(app.getPath('downloads'), 'Spool')), settingsFile.read()).settings;
  nativeTheme.themeSource = settings.theme;

  let win: BrowserWindow | null = null;
  let quitting = false;
  let blocker: number | null = null;
  const send = (channel: string, value: unknown) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, value);
  };

  /** A timeout while the rest of the computer is online means something is holding the engine's traffic. */
  async function diagnose(error: JobError, url: string): Promise<JobError> {
    if (error.code === 'held') updater.reportHeld();
    if (error.code !== 'offline' || settings.proxy) return error;
    try {
      const res = await net.fetch(new URL('/robots.txt', url).href, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
      return res.status < 500 ? blockedByFirewall(engine.paths.ytdlp, error.detail) : error;
    } catch {
      return error;
    }
  }

  // Changes are gathered up and sent a few times a second. A running download sends only itself, not the whole list.
  let listChanged = false;
  const patched = new Map<string, Job>();
  let sendTimer: NodeJS.Timeout | null = null;
  const pushSoon = () => {
    sendTimer ??= setTimeout(() => {
      sendTimer = null;
      if (listChanged) send('jobs', queue.list());
      else send('jobPatches', [...patched.values()].map(({ id, status, progress, error, result }) => ({ id, status, progress, error, result })));
      listChanged = false;
      patched.clear();
      reflect(queue.list());
    }, 100);
  };
  const queue = new Queue({
    engine,
    settings: () => settings,
    diagnose: (e, job) => diagnose(e, job.request.url),
    onChange: (jobs) => {
      jobsFile.save(jobs);
      listChanged = true;
      pushSoon();
    },
    onPatch: (job, saved) => {
      jobsFile.save(queue.list(), saved ? 400 : 10_000);
      patched.set(job.id, job);
      pushSoon();
    },
    onIdle: (finished) => {
      if (win?.isFocused() || !Notification.isSupported()) return;
      const note = new Notification({
        title: finished.length === 1 ? 'Download finished' : `${finished.length} downloads finished`,
        body: finished.length === 1 ? finished[0]!.request.title : finished.slice(0, 3).map((j) => j.request.title).join('\n'),
      });
      note.on('click', () => {
        win?.show();
        win?.focus();
      });
      note.show();
    },
  });

  /** Taskbar progress, and keeping the PC awake while something is downloading. */
  function reflect(jobs: Job[]): void {
    const active = jobs.filter((j) => j.status === 'preparing' || j.status === 'downloading' || j.status === 'processing');
    const known = active.map((j) => j.progress.fraction).filter((f) => f !== null);
    if (win && !win.isDestroyed()) win.setProgressBar(!active.length ? -1 : known.length ? known.reduce((a, b) => a + b, 0) / active.length : 2);
    if (active.length && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
    if (!active.length && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
  }

  const lock = JSON.parse(readFileSync(path.join(__dirname, 'tools.lock.json'), 'utf8')) as Record<string, { version: string }>;
  const updater = new Updater({
    engine,
    folder: path.join(data, 'engine'),
    bundled: { version: lock['yt-dlp']!.version, exe: engine.paths.ytdlp },
    fetch: (url, init) => net.fetch(url, init),
    onChange: (s) => send('engine', s),
  });

  // --- Window -------------------------------------------------------------
  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    const file = path.normalize(path.join(rendererDir, decodeURIComponent(pathname === '/' ? '/index.html' : pathname)));
    if (!file.startsWith(rendererDir + path.sep) || !existsSync(file)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));

  const overlay = () => (nativeTheme.shouldUseDarkColors ? { color: '#1d2733', symbolColor: '#e8edf2', height: 55 } : { color: '#d9e0e7', symbolColor: '#17212c', height: 55 });

  function createWindow(): void {
    win = new BrowserWindow({
      width: 1180,
      height: 800,
      minWidth: 940,
      minHeight: 620,
      show: false,
      title: 'Spool',
      backgroundColor: overlay().color,
      titleBarStyle: 'hidden',
      titleBarOverlay: overlay(),
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.once('ready-to-show', () => win?.show());
    win.on('close', (e) => {
      if (quitting) return;
      if (queue.activeCount) {
        const choice = dialog.showMessageBoxSync(win!, {
          type: 'question',
          title: 'Spool',
          message: 'Downloads are still running',
          detail: 'If you quit now they will be paused. You can continue them next time.',
          buttons: ['Keep downloading', 'Pause and quit'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (choice === 0) return e.preventDefault();
      }
      e.preventDefault();
      void shutdown();
    });
    // Windows signing out or shutting down: save now, there may be no time for more.
    win.on('session-end', () => {
      jobsFile.flush();
      settingsFile.flush();
    });
    win.on('closed', () => (win = null));
    void win.loadURL(`${APP_ORIGIN}/index.html`);
  }

  async function shutdown(): Promise<void> {
    if (quitting) return;
    quitting = true;
    win?.hide();
    analysis?.abort();
    await Promise.race([queue.pauseAll(), new Promise((r) => setTimeout(r, 9000))]);
    jobsFile.flush();
    settingsFile.flush();
    app.exit(0);
  }

  nativeTheme.on('updated', () => win?.setTitleBarOverlay(overlay()));
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.show();
    win?.focus();
  });
  app.on('before-quit', (e) => {
    if (!quitting) {
      e.preventDefault();
      void shutdown();
    }
  });
  // --- Requests from the window ------------------------------------------
  const handle = (channel: string, fn: (...args: unknown[]) => unknown) =>
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!event.senderFrame?.url.startsWith(`${APP_ORIGIN}/`)) throw new Error('Refused');
      return fn(...args);
    });

  /** The window's own requests (thumbnails, engine updates) follow the same proxy as downloads. */
  const useProxy = () =>
    session.defaultSession.setProxy(settings.proxy ? { proxyRules: settings.proxy.replace(/^socks5h:/, 'socks5:').replace(/^socks4a:/, 'socks4:').replace(/\/$/, '') } : { mode: 'system' });

  const ready = (async () => {
    await engine.clearScratch();
    await updater.choose();
    await useProxy();
  })();

  let analysis: AbortController | null = null;
  handle('analyze', async (input): Promise<Result<unknown>> => {
    analysis?.abort();
    const url = typeof input === 'string' ? normalizeUrl(input) : null;
    if (!url) return { ok: false, error: { code: 'link', message: 'That doesn’t look like a link. Copy the address of a video or playlist and paste it here.', detail: '' } };
    const mine = (analysis = new AbortController());
    try {
      await ready;
      const value = await engine.analyze(url, settings, mine.signal, updater.status.online === true);
      updater.confirmOnline();
      return { ok: true, value };
    } catch (e) {
      if (e instanceof Cancelled) return { ok: false, error: { code: 'cancelled', message: '', detail: '' } };
      const error = e instanceof EngineError ? e.info : { code: 'internal', message: 'Something went wrong inside Spool.', detail: String((e as Error)?.stack ?? e) };
      return { ok: false, error: await diagnose(error, url) };
    } finally {
      if (analysis === mine) analysis = null;
    }
  });
  // The title arrives in a fraction of a second, long before the formats do.
  handle('preview', async (input): Promise<Preview | null> => {
    const id = typeof input === 'string' ? youtubeId(input) : null;
    if (!id) return null;
    try {
      const res = await net.fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { signal: AbortSignal.timeout(5000) });
      const info = (await res.json()) as { title?: unknown; author_name?: unknown };
      return typeof info.title === 'string' ? { title: info.title, channel: typeof info.author_name === 'string' ? info.author_name : null } : null;
    } catch {
      return null;
    }
  });
  handle('cancelAnalyze', () => analysis?.abort());
  handle('addJobs', (input): Result<number> => {
    const requests = Array.isArray(input) ? input.slice(0, 5000).map(parseRequest).filter((r) => r !== null) : [];
    if (!requests.length) return { ok: false, error: { code: 'request', message: 'There was nothing to download in that selection.', detail: '' } };
    return { ok: true, value: queue.add(requests) };
  });
  const byId = (fn: (id: string) => unknown) => (id: unknown) => (typeof id === 'string' ? fn(id) : undefined);
  handle('pause', byId((id) => queue.pause(id)));
  handle('resume', byId((id) => queue.resume(id)));
  handle('remove', byId((id) => queue.remove(id)));
  handle('clearFinished', () => queue.clearFinished());
  // The window can only open files that Spool itself saved, by download id, never an arbitrary path.
  handle('open', byId(async (id) => {
    const file = queue.get(id)?.result?.path;
    return !!file && existsSync(file) && (await shell.openPath(file)) === '';
  }));
  handle('reveal', byId((id) => {
    const file = queue.get(id)?.result?.path;
    if (!file || !existsSync(file)) return false;
    shell.showItemInFolder(file);
    return true;
  }));
  handle('getJobs', () => queue.list());
  handle('getSettings', () => settings);
  handle('setSettings', (patch): Result<Settings> => {
    const next = applySettings(settings, patch);
    settings = next.settings;
    settingsFile.save(settings);
    nativeTheme.themeSource = settings.theme;
    void useProxy();
    queue.pump();
    if (next.rejected.length) {
      const message = next.rejected.includes('proxy') ? 'Enter a full proxy address, such as http://127.0.0.1:8080 or socks5://127.0.0.1:1080.' : 'That setting isn’t valid.';
      return { ok: false, error: { code: 'setting', message, detail: next.rejected.join(', ') } };
    }
    return { ok: true, value: settings };
  });
  handle('pickFolder', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Choose where to save downloads', defaultPath: settings.outputDir, properties: ['openDirectory', 'createDirectory'] });
    return r.filePaths[0] ?? null;
  });
  handle('pickCookieFile', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Choose a cookies.txt file', filters: [{ name: 'Cookies', extensions: ['txt'] }], properties: ['openFile'] });
    return r.filePaths[0] ?? null;
  });
  handle('copyText', (t) => clipboard.writeText(String(t).slice(0, 20_000)));
  handle('engineStatus', () => updater.status);
  // Each version has its own folder, so updating never has to wait for downloads or interrupt them.
  handle('updateEngine', () => updater.update(settings));

  queue.restore(jobsFile.read());
  // Nothing may start until the engine is in place.
  queue.hold();
  createWindow();
  await ready;
  queue.release();
  // The first run after an install is slow while antivirus scans the engine. Get that over with before a link is pasted.
  void updater.watchConnection(() => settings.proxy);
  await updater.activatePending(settings.proxy);
  if (settings.autoUpdate && !process.env.SPOOL_NO_UPDATE && (await updater.due())) await updater.update(settings);
}
