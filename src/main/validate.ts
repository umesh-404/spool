import { normalizeUrl } from '../shared/text';
import type { Extras, JobRequest, Selection } from '../shared/types';

/** Rebuilds a request from the window field by field, so nothing unexpected reaches the command line. */
export function parseRequest(input: unknown): JobRequest | null {
  const r = input as Partial<JobRequest> | null;
  if (!r || typeof r !== 'object') return null;
  const url = typeof r.url === 'string' ? normalizeUrl(r.url) : null;
  const selection = parseSelection(r.selection);
  if (!url || !selection) return null;
  const p = r.playlist;
  return {
    url,
    title: text(r.title, 500) ?? 'Untitled',
    channel: text(r.channel, 200),
    thumbnail: typeof r.thumbnail === 'string' && /^https?:/.test(r.thumbnail) ? r.thumbnail : null,
    duration: positive(r.duration),
    selection,
    extras: parseExtras(r.extras),
    label: text(r.label, 100) ?? '',
    expectedBytes: positive(r.expectedBytes),
    playlist:
      p && typeof p === 'object'
        ? { title: text(p.title, 300) ?? 'Playlist', index: positive(p.index) ?? 1, total: positive(p.total) ?? 1, numbered: p.numbered === true, folder: p.folder === true }
        : null,
  };
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : null);
const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
// Ids go into a yt-dlp selector, where + / , ( ) [ ] are syntax.
const formatId = (v: unknown) => (typeof v === 'string' && v.length <= 100 && !/[+/,()[\]\s]/.test(v) && !v.startsWith('-') ? v : null);

function parseSelection(input: unknown): Selection | null {
  const s = input as Selection | null;
  if (!s || typeof s !== 'object') return null;
  if (s.kind === 'video' && ['mkv', 'mp4', 'h264', 'webm'].includes(s.container)) {
    return { kind: 'video', container: s.container, video: formatId(s.video), audio: formatId(s.audio), maxRes: positive(s.maxRes) };
  }
  if (s.kind === 'audio' && ['original', 'mp3', 'm4a', 'opus', 'flac', 'wav'].includes(s.target)) {
    return { kind: 'audio', target: s.target, audio: formatId(s.audio) };
  }
  if (s.kind === 'exact') {
    const video = formatId(s.video);
    const audio = formatId(s.audio);
    return video || audio ? { kind: 'exact', video, audio } : null;
  }
  return null;
}

function parseExtras(input: unknown): Extras {
  const e = (input ?? {}) as Partial<Extras>;
  return {
    subtitles: Array.isArray(e.subtitles) ? e.subtitles.filter((c) => typeof c === 'string' && /^[\w-]{1,40}$/.test(c)).slice(0, 50) : [],
    subtitleMode: e.subtitleMode === 'files' ? 'files' : 'embed',
    cover: e.cover === true,
    metadata: e.metadata === true,
    removeSponsors: e.removeSponsors === true,
  };
}
