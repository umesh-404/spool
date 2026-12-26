import type { AudioTarget, MediaInfo, PlaylistEntry, Stream, SubtitleTrack, VideoContainer, VideoInfo } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any -- yt-dlp's JSON has no published schema */
type Raw = Record<string, any>;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

export function codecName(codec: string | null): string {
  if (!codec) return 'Unknown';
  const c = codec.toLowerCase();
  if (c.startsWith('av01') || c === 'av1') return 'AV1';
  if (c.startsWith('vp9') || c.startsWith('vp09')) return 'VP9';
  if (c.startsWith('vp8') || c.startsWith('vp08')) return 'VP8';
  if (c.startsWith('avc') || c.startsWith('h264')) return 'H.264';
  if (c.startsWith('hev') || c.startsWith('hvc') || c.startsWith('hevc') || c.startsWith('h265')) return 'H.265';
  if (c.startsWith('dvh')) return 'Dolby Vision';
  if (c.startsWith('mp4a') || c === 'aac') return 'AAC';
  if (c.startsWith('opus')) return 'Opus';
  if (c.startsWith('vorbis')) return 'Vorbis';
  if (c.startsWith('ec-3') || c === 'eac3') return 'Dolby Digital Plus';
  if (c.startsWith('ac-3') || c === 'ac3') return 'Dolby Digital';
  if (c.startsWith('mp3')) return 'MP3';
  if (c.startsWith('flac')) return 'FLAC';
  return codec.split('.')[0]!.toUpperCase();
}

function toStream(f: Raw, duration: number | null): Stream | null {
  const id = str(f.format_id);
  if (!id || f.has_drm === true || f.ext === 'mhtml') return null;
  const noVideo = f.vcodec === 'none';
  const noAudio = f.acodec === 'none';
  if (noVideo && noAudio) return null;
  // Sites that don't report codecs leave these null; such files normally hold both.
  const kind = noVideo ? 'audio' : noAudio ? 'video' : 'both';

  const width = num(f.width);
  const height = num(f.height);
  // YouTube's own label is right for ultrawide video, where the height alone is not.
  const labelled = /^(\d{3,4})p/.exec(str(f.format_note) ?? '');
  const res = noVideo ? null : labelled ? Number(labelled[1]) : width && height ? Math.min(width, height) : height;
  const kbps = num(f.tbr) ?? num(kind === 'audio' ? f.abr : f.vbr);
  const exact = num(f.filesize);
  const bytes = exact ?? num(f.filesize_approx) ?? (kbps && duration ? Math.round((kbps * 1000 * duration) / 8) : null);
  const range = str(f.dynamic_range);
  return {
    id,
    kind,
    ext: str(f.ext) ?? 'unknown',
    res,
    width,
    height,
    fps: noVideo ? null : num(f.fps),
    hdr: !noVideo && range && range !== 'SDR' ? range : null,
    vcodec: noVideo ? null : str(f.vcodec),
    acodec: noAudio ? null : str(f.acodec),
    kbps,
    bytes,
    bytesExact: exact !== null,
    language: str(f.language),
    languageRank: typeof f.language_preference === 'number' ? f.language_preference : -1,
    channels: num(f.audio_channels),
    note: str(f.format_note) ?? '',
  };
}

function subtitles(j: Raw): SubtitleTrack[] {
  const out: SubtitleTrack[] = [];
  const nameOf = (tracks: any, code: string) => str(Array.isArray(tracks) ? tracks.find((t: Raw) => t?.name)?.name : null) ?? code;
  for (const [code, tracks] of Object.entries((j.subtitles ?? {}) as Raw)) {
    if (code !== 'live_chat') out.push({ code, name: nameOf(tracks, code), auto: false });
  }
  const taken = new Set(out.map((t) => t.code));
  const auto = (j.automatic_captions ?? {}) as Raw;
  const spoken = str(j.language);
  // YouTube offers machine translations into well over 100 languages. Only the original transcript is useful by default.
  const codes = Object.keys(auto).filter((c) => c.endsWith('-orig'));
  if (!codes.length && spoken && auto[spoken]) codes.push(spoken);
  for (const code of codes) {
    if (!taken.has(code)) out.push({ code, name: nameOf(auto[code], code).replace(/ \(Original\)$/i, ''), auto: true });
  }
  return out;
}

function thumbnailOf(j: Raw): string | null {
  const direct = str(j.thumbnail);
  if (direct?.startsWith('http')) return direct;
  const list = Array.isArray(j.thumbnails) ? j.thumbnails.filter((t: Raw) => str(t?.url)?.startsWith('http')) : [];
  return list.length ? String(list[list.length - 1].url) : null;
}

/** The playlist a watch link belongs to, if any. Mixes (RD...) are endless, so they are left out. */
export function playlistUrlOf(url: string): string | null {
  try {
    const u = new URL(url);
    const list = u.searchParams.get('list');
    if (!/(^|\.)(youtube\.com|youtu\.be)$/.test(u.hostname) || !list || /^(RD|WL$|LL$)/.test(list)) return null;
    const isVideo = u.hostname.endsWith('youtu.be') || u.searchParams.has('v');
    return isVideo ? `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}` : null;
  } catch {
    return null;
  }
}

function flatten(entries: any[], depth = 0): Raw[] {
  return entries.flatMap((e) => (!e ? [] : Array.isArray(e.entries) && depth < 3 ? flatten(e.entries, depth + 1) : [e]));
}

export const PLAYLIST_LIMIT = 2000;

export function parseInfo(j: Raw, url: string, warning: string | null = null): MediaInfo {
  if (j._type === 'playlist' || Array.isArray(j.entries)) {
    const raw = flatten(j.entries ?? []);
    const seen = new Set<string>();
    const entries: PlaylistEntry[] = [];
    for (const e of raw) {
      const link = str(e.webpage_url) ?? str(e.url);
      if (!link || !/^https?:/.test(link) || seen.has(link)) continue;
      seen.add(link);
      const title = str(e.title);
      entries.push({
        url: link,
        id: str(e.id) ?? link,
        title: title ?? 'Unavailable video',
        channel: str(e.channel) ?? str(e.uploader),
        duration: num(e.duration),
        thumbnail: thumbnailOf(e),
        available: !!title && !/^\[(private|deleted) video\]$/i.test(title),
      });
    }
    return {
      type: 'playlist',
      url,
      title: str(j.title) ?? 'Playlist',
      channel: str(j.channel) ?? str(j.uploader),
      entries,
      truncated: raw.length >= PLAYLIST_LIMIT,
    };
  }
  const duration = num(j.duration);
  const formats: Raw[] = Array.isArray(j.formats) ? j.formats : j.url ? [j] : [];
  const status = str(j.live_status);
  return {
    type: 'video',
    url: str(j.webpage_url) ?? url,
    id: str(j.id) ?? '',
    title: str(j.title) ?? 'Untitled',
    channel: str(j.channel) ?? str(j.uploader),
    duration,
    uploadDate: str(j.upload_date),
    thumbnail: thumbnailOf(j),
    live: status === 'is_upcoming' ? 'upcoming' : status === 'is_live' || j.is_live === true ? 'live' : 'no',
    startsAt: num(j.release_timestamp),
    streams: formats.map((f) => toStream(f, duration)).filter((s) => s !== null),
    subtitles: subtitles(j),
    hasChapters: Array.isArray(j.chapters) && j.chapters.length > 0,
    playlistUrl: playlistUrlOf(url),
    isYouTube: /^youtube/i.test(str(j.extractor_key) ?? str(j.extractor) ?? ''),
    warning,
  };
}

const isAvc = (s: Stream) => codecName(s.vcodec) === 'H.264';
const videoFits: Record<VideoContainer, (s: Stream) => boolean> = {
  mkv: () => true,
  mp4: (s) => (s.vcodec ? codecName(s.vcodec) !== 'VP8' : s.ext === 'mp4'),
  h264: isAvc,
  webm: (s) => (s.vcodec ? ['AV1', 'VP9', 'VP8'].includes(codecName(s.vcodec)) : s.ext === 'webm'),
};
/** Codecs that most players expect inside an MP4. VP9 is legal there but less widely supported. */
const mp4Native = (s: Stream) => ['AV1', 'H.264', 'H.265', 'Dolby Vision'].includes(codecName(s.vcodec)) || !s.vcodec;
const audioFits: Record<VideoContainer, (s: Stream) => boolean> = {
  mkv: () => true,
  mp4: (s) => codecName(s.acodec) === 'AAC',
  h264: (s) => codecName(s.acodec) === 'AAC',
  webm: (s) => ['Opus', 'Vorbis'].includes(codecName(s.acodec)),
};

export interface AudioLanguage {
  code: string;
  original: boolean;
}

export function audioLanguages(streams: Stream[]): AudioLanguage[] {
  const best = new Map<string, number>();
  for (const s of streams) {
    if (s.kind === 'audio' && s.language) best.set(s.language, Math.max(best.get(s.language) ?? -99, s.languageRank));
  }
  if (best.size < 2) return [];
  const top = Math.max(...best.values());
  return [...best].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([code, rank]) => ({ code, original: rank === top }));
}

/** yt-dlp lists formats worst to best, so the last match is the best one. */
export function bestAudio(streams: Stream[], fits: (s: Stream) => boolean, language: string | null = null): Stream | null {
  const audio = streams.filter((s) => s.kind === 'audio');
  const inLanguage = language ? audio.filter((s) => s.language === language) : [];
  const pool = inLanguage.length ? inLanguage : topLanguage(audio);
  return pool.findLast(fits) ?? pool.at(-1) ?? null;
}

function topLanguage(audio: Stream[]): Stream[] {
  const top = Math.max(...audio.map((s) => s.languageRank));
  return audio.filter((s) => s.languageRank === top);
}

export interface VideoChoice {
  key: string;
  res: number | null;
  fps: number | null;
  hdr: string | null;
  video: Stream;
  audio: Stream | null;
  bytes: number | null;
  bytesExact: boolean;
}

export function qualityLabel(c: { res: number | null; fps: number | null; hdr: string | null }): string {
  const res = c.res ? `${c.res}p` : 'Original size';
  return `${res}${c.fps && c.fps > 30.5 ? Math.round(c.fps) : ''}${c.hdr ? ' HDR' : ''}`;
}

/** One row per distinct picture quality, best first, each paired with the best audio that suits the file type. */
export function videoChoices(info: VideoInfo, container: VideoContainer, language: string | null = null): VideoChoice[] {
  const groups = new Map<string, Stream[]>();
  for (const s of info.streams) {
    if (s.kind === 'audio' || !videoFits[container](s)) continue;
    const key = qualityLabel(s);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const audio = bestAudio(info.streams, audioFits[container], language);
  const usableAudio = audio && (container !== 'webm' || audioFits.webm(audio)) ? audio : null;
  const choices: VideoChoice[] = [];
  for (const [key, group] of groups) {
    const pool = container === 'mp4' && group.some(mp4Native) ? group.filter(mp4Native) : group;
    const separate = pool.filter((s) => s.kind === 'video');
    const video = (usableAudio && separate.at(-1)) || pool.findLast((s) => s.kind === 'both') || pool.at(-1)!;
    const track = video.kind === 'both' ? null : usableAudio;
    const parts = track ? [video, track] : [video];
    choices.push({
      key,
      res: video.res,
      fps: video.fps,
      hdr: video.hdr,
      video,
      audio: track,
      bytes: parts.every((p) => p.bytes) ? parts.reduce((n, p) => n + p.bytes!, 0) : null,
      bytesExact: parts.every((p) => p.bytesExact),
    });
  }
  return choices.sort((a, b) => (b.res ?? 0) - (a.res ?? 0) || (b.fps ?? 0) - (a.fps ?? 0) || Number(!!b.hdr) - Number(!!a.hdr));
}

export interface AudioChoice {
  target: AudioTarget;
  source: Stream | null;
  converted: boolean;
  bytes: number | null;
}

export function audioChoice(info: VideoInfo, target: AudioTarget, language: string | null = null): AudioChoice {
  const wanted = target === 'm4a' ? 'AAC' : target === 'opus' ? 'Opus' : null;
  const source = bestAudio(info.streams, (s) => !wanted || codecName(s.acodec) === wanted, language);
  const converted = target !== 'original' && !(wanted && source && codecName(source.acodec) === wanted);
  const seconds = info.duration;
  const kbps = target === 'mp3' ? 320 : target === 'wav' ? 1536 : null;
  const bytes = !converted ? (source?.bytes ?? null) : kbps && seconds ? Math.round((kbps * 1000 * seconds) / 8) : null;
  return { target, source, converted, bytes };
}

export const hasAudio = (info: VideoInfo) => info.streams.some((s) => s.kind !== 'video');

export const containerName: Record<VideoContainer, string> = { mkv: 'MKV', mp4: 'MP4', h264: 'MP4 (H.264)', webm: 'WebM' };
export const audioName: Record<AudioTarget, string> = {
  original: 'Original audio',
  mp3: 'MP3',
  m4a: 'M4A',
  opus: 'Opus',
  flac: 'FLAC',
  wav: 'WAV',
};
