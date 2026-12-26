export function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '';
  if (n < 1000) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 999.5 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2)} ${units[i]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}\u00a0s\u00a0left`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}\u00a0min\u00a0left`;
  const h = Math.floor(seconds / 3600);
  return `${h}\u00a0h\u00a0${Math.round((seconds % 3600) / 60)}\u00a0min\u00a0left`;
}

/** Accepts what people actually paste: missing scheme, stray spaces, text around the link. */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  const found = /https?:\/\/[^\s<>"']+/i.exec(text)?.[0] ?? (/^[\w-]+(\.[\w-]+)+([/?#:]\S*)?$/.test(text) ? `https://${text}` : null);
  if (!found) return null;
  try {
    const u = new URL(found);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname ? u.href : null;
  } catch {
    return null;
  }
}

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** Makes any title safe as a Windows file name, keeping its characters where possible. */
export function safeName(title: string, maxLength = 150): string {
  let name = title
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s*[:|]\s*/g, ' - ')
    .replace(/"/g, "'")
    .replace(/[<>/\\]/g, '-')
    .replace(/[?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length > maxLength) {
    // Cut between whole characters so an emoji is never split in half.
    const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name);
    let cut = '';
    for (const { segment } of segments) {
      if (cut.length + segment.length > maxLength) break;
      cut += segment;
    }
    name = cut;
  }
  name = name.replace(/^[. ]+/, '').replace(/[. ]+$/, '');
  if (!name) return 'Untitled';
  return RESERVED.test(name) ? `_${name}` : name;
}

/** The video id in a YouTube link, or null for anything else. */
export function youtubeId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    const id = host === 'youtu.be' ? u.pathname.slice(1) : host === 'youtube.com' ? (u.searchParams.get('v') ?? /^\/(?:shorts|live|embed)\/([^/]+)/.exec(u.pathname)?.[1]) : null;
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** A size that suits the small pictures in lists. YouTube's full-size ones are up to 1280 pixels wide. */
export function smallThumbnail(url: string): string {
  return url.replace(/^(https:\/\/i\.ytimg\.com\/vi(?:_webp)?\/[\w-]{11})\/.*$/, '$1/mqdefault.jpg').replace('/vi_webp/', '/vi/');
}
