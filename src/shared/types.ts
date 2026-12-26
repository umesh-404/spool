export type VideoContainer = 'mkv' | 'mp4' | 'h264' | 'webm';
export type AudioTarget = 'original' | 'mp3' | 'm4a' | 'opus' | 'flac' | 'wav';

/** One downloadable stream, normalised from yt-dlp's format list. */
export interface Stream {
  id: string;
  kind: 'video' | 'audio' | 'both';
  ext: string;
  /** Quality class as people say it: 2160 for "2160p". */
  res: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  /** null for SDR, otherwise HDR10, HLG, DV... */
  hdr: string | null;
  vcodec: string | null;
  acodec: string | null;
  kbps: number | null;
  bytes: number | null;
  bytesExact: boolean;
  language: string | null;
  languageRank: number;
  channels: number | null;
  note: string;
}

export interface SubtitleTrack {
  code: string;
  name: string;
  auto: boolean;
}

export interface VideoInfo {
  type: 'video';
  url: string;
  id: string;
  title: string;
  channel: string | null;
  duration: number | null;
  uploadDate: string | null;
  thumbnail: string | null;
  live: 'no' | 'live' | 'upcoming';
  startsAt: number | null;
  streams: Stream[];
  subtitles: SubtitleTrack[];
  hasChapters: boolean;
  /** Set when the link also points into a playlist. */
  playlistUrl: string | null;
  isYouTube: boolean;
  warning: string | null;
}

export interface PlaylistEntry {
  url: string;
  id: string;
  title: string;
  channel: string | null;
  duration: number | null;
  thumbnail: string | null;
  available: boolean;
}

export interface PlaylistInfo {
  type: 'playlist';
  url: string;
  title: string;
  channel: string | null;
  entries: PlaylistEntry[];
  truncated: boolean;
}

export type MediaInfo = VideoInfo | PlaylistInfo;

export type Selection =
  | { kind: 'video'; container: VideoContainer; video: string | null; audio: string | null; maxRes: number | null }
  | { kind: 'audio'; target: AudioTarget; audio: string | null }
  | { kind: 'exact'; video: string | null; audio: string | null };

export interface Extras {
  subtitles: string[];
  subtitleMode: 'embed' | 'files';
  cover: boolean;
  metadata: boolean;
  removeSponsors: boolean;
}

export interface JobRequest {
  url: string;
  title: string;
  channel: string | null;
  thumbnail: string | null;
  duration: number | null;
  selection: Selection;
  extras: Extras;
  /** What was asked for, in words, such as "2160p60 HDR, MKV". */
  label: string;
  expectedBytes: number | null;
  playlist: { title: string; index: number; total: number; numbered: boolean; folder: boolean } | null;
}

export type JobStatus = 'queued' | 'preparing' | 'downloading' | 'processing' | 'paused' | 'done' | 'failed';

export interface JobProgress {
  fraction: number | null;
  downloaded: number;
  total: number | null;
  speed: number | null;
  eta: number | null;
  /** Shown while processing, e.g. "Merging video and audio". */
  step: string | null;
}

export interface JobError {
  code: string;
  message: string;
  detail: string;
}

export interface JobResult {
  path: string;
  bytes: number;
  /** Measured from the finished file, not from what was requested. */
  actual: string;
  notes: string[];
}

export interface Job {
  id: string;
  request: JobRequest;
  outputDir: string;
  status: JobStatus;
  progress: JobProgress;
  error: JobError | null;
  result: JobResult | null;
  addedAt: number;
}

export type CookieSource = { type: 'none' } | { type: 'firefox' } | { type: 'file'; path: string };
export type NamePattern = 'title' | 'title-quality' | 'channel-title';

export interface Settings {
  outputDir: string;
  concurrent: number;
  /** Kilobytes per second, 0 for no limit. */
  speedLimit: number;
  naming: NamePattern;
  container: VideoContainer;
  audioTarget: AudioTarget;
  cover: boolean;
  metadata: boolean;
  removeSponsors: boolean;
  cookies: CookieSource;
  proxy: string;
  theme: 'system' | 'light' | 'dark';
  autoUpdate: boolean;
  channel: 'stable' | 'nightly';
}

export interface EngineStatus {
  version: string | null;
  updating: boolean;
  message: string | null;
  /** False once a check shows the engine can't get online; null until the first check finishes. */
  online: boolean | null;
}

/** The parts of a job that change while it runs, sent on their own so long queues stay cheap to update. */
export type JobPatch = Pick<Job, 'id' | 'status' | 'progress' | 'error' | 'result'>;

/** What can be shown about a link before its formats are known. */
export interface Preview {
  title: string;
  channel: string | null;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: JobError };

export interface SpoolApi {
  analyze(url: string): Promise<Result<MediaInfo>>;
  cancelAnalyze(): Promise<void>;
  preview(url: string): Promise<Preview | null>;
  addJobs(requests: JobRequest[]): Promise<Result<number>>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  clearFinished(): Promise<void>;
  open(id: string): Promise<boolean>;
  reveal(id: string): Promise<boolean>;
  getJobs(): Promise<Job[]>;
  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Result<Settings>>;
  pickFolder(): Promise<string | null>;
  pickCookieFile(): Promise<string | null>;
  copyText(text: string): Promise<void>;
  engineStatus(): Promise<EngineStatus>;
  updateEngine(): Promise<EngineStatus>;
  onJobs(cb: (jobs: Job[]) => void): () => void;
  onJobPatches(cb: (patches: JobPatch[]) => void): () => void;
  onEngine(cb: (status: EngineStatus) => void): () => void;
}
