import type { JobRequest, Settings } from '../shared/types';

export interface EnginePaths {
  ytdlp: string;
  /** Folder holding ffmpeg.exe and ffprobe.exe. */
  ffmpegDir: string;
  deno: string;
  cacheDir: string;
  /** Root for per-run scratch folders. */
  scratchDir: string;
}

export const MARK = {
  progress: 'SPOOL-PROGRESS ',
  step: 'SPOOL-STEP ',
  plan: 'SPOOL-PLAN ',
  file: 'SPOOL-FILE ',
};

/** Format ids that can be placed in a yt-dlp selector without being read as syntax. */
export const SAFE_ID = /^[\w][\w.-]*$/;

export function commonArgs(paths: EnginePaths, settings: Pick<Settings, 'proxy'>, cookieFile: string | null, firefox: boolean): string[] {
  const args = [
    // Personal yt-dlp configs and plugins would change behaviour in ways the app can't predict.
    '--ignore-config', '--no-plugin-dirs',
    '--encoding', 'utf-8', '--color', 'never',
    '--js-runtimes', `deno:${paths.deno}`,
    '--ffmpeg-location', paths.ffmpegDir,
    '--cache-dir', paths.cacheDir,
    '--socket-timeout', '20',
  ];
  if (settings.proxy) args.push('--proxy', settings.proxy);
  if (cookieFile) args.push('--cookies', cookieFile);
  else if (firefox) args.push('--cookies-from-browser', 'firefox');
  return args;
}

export function analyzeArgs(url: string, playlistLimit: number): string[] {
  return [
    '--dump-single-json', '--flat-playlist', '--no-playlist', '--ignore-no-formats-error',
    '--playlist-end', String(playlistLimit),
    // Someone is waiting on this, so give up sooner than a download would. The later timeout wins.
    '--socket-timeout', '12', '--retries', '1', '--extractor-retries', '1',
    '--', url,
  ];
}

/** The yt-dlp selector and sort order for a request, best quality first. */
export function formatArgs(sel: JobRequest['selection']): string[] {
  if (sel.kind === 'exact') return ['-f', [sel.video, sel.audio].filter(Boolean).join('+')];

  if (sel.kind === 'audio') {
    const byCodec = sel.target === 'm4a' ? 'ba[acodec^=mp4a]/' : sel.target === 'opus' ? 'ba[acodec=opus]/' : '';
    const chosen = sel.audio && SAFE_ID.test(sel.audio) ? `${sel.audio}/` : '';
    const args = ['-f', `${chosen}${byCodec}ba/b`, '--extract-audio', '--audio-format', sel.target === 'original' ? 'best' : sel.target];
    if (sel.target === 'mp3') args.push('--audio-quality', '320K');
    else if (sel.target !== 'original') args.push('--audio-quality', '0');
    return args;
  }

  const ids = [sel.video, sel.audio].filter((id) => id !== null);
  const chosen = sel.video && ids.every((id) => SAFE_ID.test(id)) ? `${ids.join('+')}/` : '';
  const general = {
    mkv: 'bv*+ba/b',
    mp4: 'bv*[vcodec!^=vp8]+ba[acodec^=mp4a]/bv*+ba/b',
    h264: "bv*[vcodec~='^(avc|h264)']+ba[acodec^=mp4a]/b[vcodec~='^(avc|h264)']",
    webm: "bv*[vcodec~='^(vp|av01)']+ba[acodec~='^(opus|vorbis)']/b[ext=webm]",
  }[sel.container];
  const container = sel.container === 'h264' ? 'mp4' : sel.container;
  const args = ['-f', chosen + general, '--merge-output-format', container, '--remux-video', container];
  if (sel.maxRes) args.push('-S', `res:${sel.maxRes}`);
  return args;
}

export function downloadArgs(req: JobRequest, settings: Settings, opts: { skipSubtitles?: boolean; politeDelay?: boolean; infoFile?: string | null } = {}): string[] {
  const { selection: sel, extras } = req;
  const args = [
    '--no-playlist', '--newline', '--progress', '--progress-delta', '0.25',
    '--progress-template',
    `download:${MARK.progress}%(progress.{status,downloaded_bytes,total_bytes,total_bytes_estimate,speed,eta})j %(info.format_id)j`,
    '--progress-template', `postprocess:${MARK.step}%(progress.{status,postprocessor})j`,
    '--print', `before_dl:${MARK.plan}{"single":%(.{format_id,filesize,filesize_approx})j,"parts":%(requested_formats.:.{format_id,filesize,filesize_approx}|[])j}`,
    '--print', `after_move:${MARK.file}%(filepath)j`,
    // Short fixed names while working. The app gives the finished file its real name.
    '-o', 'media.%(ext)s',
    '--concurrent-fragments', '4', '--retries', '10', '--fragment-retries', '10', '--file-access-retries', '10',
    // Without this, yt-dlp skips missing pieces and leaves a gap in the video without failing.
    '--abort-on-unavailable-fragments',
    ...formatArgs(sel),
  ];
  if (settings.speedLimit > 0) args.push('--limit-rate', `${settings.speedLimit}K`);
  if (opts.politeDelay) args.push('--sleep-interval', '3', '--max-sleep-interval', '8');

  if (extras.metadata) args.push('--embed-metadata', '--no-embed-info-json');
  const isVideo = sel.kind === 'video';
  const coverFits = isVideo ? sel.container !== 'webm' : sel.kind === 'audio' && sel.target !== 'wav';
  if (extras.cover && coverFits) args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');

  if (extras.subtitles.length && sel.kind !== 'audio' && !opts.skipSubtitles) {
    const embed = extras.subtitleMode === 'embed' && isVideo;
    // WebM can only hold WebVTT. yt-dlp drops anything else with nothing more than a warning.
    const format = embed && sel.container === 'webm' ? 'vtt' : 'srt';
    args.push('--write-subs', '--write-auto-subs', '--sub-langs', extras.subtitles.map(escapeRegex).join(','), '--convert-subs', format);
    if (embed) args.push('--embed-subs');
  }
  if (extras.removeSponsors && sel.kind !== 'exact') args.push('--sponsorblock-remove', 'sponsor,selfpromo,interaction');
  // Details read moments ago save a second trip to the site. If they've gone stale, yt-dlp fetches them again by itself.
  if (opts.infoFile) args.push('--load-info-json', opts.infoFile);
  else args.push('--', req.url);
  return args;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
