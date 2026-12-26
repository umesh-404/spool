import path from 'node:path';
import type { CookieSource, Settings } from '../shared/types';

export function defaultSettings(outputDir: string): Settings {
  return {
    outputDir,
    concurrent: 2,
    speedLimit: 0,
    naming: 'title-quality',
    container: 'mkv',
    audioTarget: 'original',
    cover: true,
    metadata: true,
    removeSponsors: false,
    cookies: { type: 'none' },
    proxy: '',
    theme: 'system',
    autoUpdate: true,
    channel: 'stable',
  };
}

const oneOf = <T extends string>(...allowed: T[]) => (v: unknown): v is T => allowed.includes(v as T);
const bool = (v: unknown): v is boolean => typeof v === 'boolean';
const absolute = (v: unknown): v is string => typeof v === 'string' && path.isAbsolute(v) && !v.includes('\0');

function cookieSource(v: unknown): v is CookieSource {
  const c = v as CookieSource | null;
  return !!c && (c.type === 'none' || c.type === 'firefox' || (c.type === 'file' && absolute(c.path)));
}

export function validProxy(v: unknown): v is string {
  if (v === '') return true;
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return /^(https?|socks4a?|socks5h?):$/.test(u.protocol) && !!u.hostname;
  } catch {
    return false;
  }
}

const VALID: { [K in keyof Settings]: (v: unknown) => boolean } = {
  outputDir: absolute,
  concurrent: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5,
  speedLimit: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000_000,
  naming: oneOf('title', 'title-quality', 'channel-title'),
  container: oneOf('mkv', 'mp4', 'h264', 'webm'),
  audioTarget: oneOf('original', 'mp3', 'm4a', 'opus', 'flac', 'wav'),
  cover: bool,
  metadata: bool,
  removeSponsors: bool,
  cookies: cookieSource,
  proxy: validProxy,
  theme: oneOf('system', 'light', 'dark'),
  autoUpdate: bool,
  channel: oneOf('stable', 'nightly'),
};

/** Applies only known, well-formed values. Returns the names of any that were rejected. */
export function applySettings(base: Settings, patch: unknown): { settings: Settings; rejected: string[] } {
  const settings = { ...base };
  const rejected: string[] = [];
  if (patch && typeof patch === 'object') {
    for (const [key, value] of Object.entries(patch)) {
      if (!Object.hasOwn(VALID, key)) continue;
      if (VALID[key as keyof Settings](value)) Object.assign(settings, { [key]: value });
      else rejected.push(key);
    }
  }
  return { settings, rejected };
}
