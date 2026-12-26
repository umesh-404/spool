import { describe, expect, it } from 'vitest';
import { classifyError } from '../../src/shared/errors';
import { audioChoice, audioLanguages, parseInfo, playlistUrlOf, qualityLabel, videoChoices } from '../../src/shared/formats';
import { formatBytes, formatDuration, normalizeUrl, safeName, smallThumbnail, youtubeId } from '../../src/shared/text';
import type { PlaylistInfo, VideoInfo } from '../../src/shared/types';
import youtube from './youtube.json';

const info = parseInfo(youtube, 'https://www.youtube.com/watch?v=abc') as VideoInfo;

describe('YouTube-shaped formats', () => {
  it('drops storyboards and copy-protected streams', () => {
    expect(info.streams.map((s) => s.id)).not.toContain('sb0');
    expect(info.streams.map((s) => s.id)).not.toContain('drm-1');
  });
  it('offers every picture quality once, best first, using YouTube’s own labels for ultrawide', () => {
    expect(videoChoices(info, 'mkv').map((c) => c.key)).toEqual(['4320p60 HDR', '4320p60', '2160p60 HDR', '2160p60', '1080p60', '360p']);
  });
  it('picks codecs and audio that suit each file type', () => {
    const pick = (c: 'mkv' | 'mp4' | 'h264' | 'webm', key: string) => {
      const x = videoChoices(info, c).find((v) => v.key === key);
      return x && [x.video.id, x.audio?.id];
    };
    expect(pick('mkv', '2160p60')).toEqual(['401', '251']);
    expect(pick('mp4', '2160p60')).toEqual(['401', '140']);
    expect(pick('webm', '2160p60')).toEqual(['401', '251']);
    expect(pick('h264', '1080p60')).toEqual(['299', '140']);
    expect(pick('h264', '2160p60')).toBeUndefined();
    expect(pick('mkv', '360p')).toEqual(['134', '251']);
  });
  it('uses the original language unless another is chosen', () => {
    expect(audioLanguages(info.streams)).toEqual([{ code: 'en', original: true }, { code: 'es', original: false }]);
    expect(audioChoice(info, 'original').source?.id).toBe('251');
    expect(audioChoice(info, 'original', 'es').source?.id).toBe('251-es');
    expect(audioChoice(info, 'm4a')).toMatchObject({ converted: false, source: { id: '140' } });
    expect(audioChoice(info, 'flac').converted).toBe(true);
  });
  it('keeps real subtitles and the original transcript, not 100 machine translations', () => {
    expect(info.subtitles).toEqual([{ code: 'en', name: 'English', auto: false }, { code: 'en-orig', name: 'English', auto: true }]);
  });
  it('adds up sizes and says when they are estimates', () => {
    expect(videoChoices(info, 'mkv').at(-1)).toMatchObject({ bytes: 5_000_000 + 3_000_000, bytesExact: true });
  });
  it('labels', () => {
    expect(qualityLabel({ res: 1080, fps: 59.94, hdr: null })).toBe('1080p60');
    expect(qualityLabel({ res: 720, fps: 29.97, hdr: 'HLG' })).toBe('720p HDR');
    expect(qualityLabel({ res: null, fps: null, hdr: null })).toBe('Original size');
  });
});

describe('odd inputs', () => {
  it('handles a bare file with no codec information', () => {
    const v = parseInfo({ id: 'x', title: 'x', formats: [{ format_id: '0', ext: 'mp4', url: 'u' }] }, 'http://x/x.mp4') as VideoInfo;
    expect(videoChoices(v, 'mkv')).toHaveLength(1);
    expect(videoChoices(v, 'mp4')[0]!.audio).toBeNull();
    expect(videoChoices(v, 'webm')).toHaveLength(0);
  });
  it('handles audio-only and silent sources', () => {
    const a = parseInfo({ id: 'a', formats: [{ format_id: '1', vcodec: 'none', acodec: 'opus', ext: 'webm' }] }, 'u') as VideoInfo;
    expect(videoChoices(a, 'mkv')).toHaveLength(0);
    const v = parseInfo({ id: 'v', formats: [{ format_id: '1', vcodec: 'vp9', acodec: 'none', ext: 'webm', width: 100, height: 200 }] }, 'u') as VideoInfo;
    expect(videoChoices(v, 'mkv')[0]).toMatchObject({ audio: null, res: 100 });
  });
  it('flattens channels, removes duplicates and marks unavailable videos', () => {
    const p = parseInfo(
      { _type: 'playlist', title: 'Chan', entries: [{ _type: 'playlist', entries: [{ id: '1', url: 'https://y/1', title: 'One' }, null] }, { id: '1', url: 'https://y/1', title: 'One' }, { id: '2', url: 'https://y/2', title: '[Private video]' }] },
      'u',
    ) as PlaylistInfo;
    expect(p.entries.map((e) => [e.title, e.available])).toEqual([['One', true], ['[Private video]', false]]);
  });
  it('spots a playlist behind a video link, but not endless mixes', () => {
    expect(playlistUrlOf('https://www.youtube.com/watch?v=a&list=PL1')).toBe('https://www.youtube.com/playlist?list=PL1');
    expect(playlistUrlOf('https://youtu.be/a?list=PL1')).toBe('https://www.youtube.com/playlist?list=PL1');
    expect(playlistUrlOf('https://www.youtube.com/watch?v=a&list=RDa')).toBeNull();
    expect(playlistUrlOf('https://www.youtube.com/playlist?list=PL1')).toBeNull();
  });
});

describe('text', () => {
  it('accepts links the way people paste them', () => {
    expect(normalizeUrl('  youtu.be/abc ')).toBe('https://youtu.be/abc');
    expect(normalizeUrl('watch this https://youtu.be/abc?t=1 lol')).toBe('https://youtu.be/abc?t=1');
    for (const bad of ['', 'hello world', '--exec calc', 'file:///c:/x', 'javascript:alert(1)', 'C:\\x']) expect(normalizeUrl(bad)).toBeNull();
  });
  it('finds the video id in every kind of YouTube link', () => {
    for (const u of ['https://www.youtube.com/watch?v=8fYBnwVEdx8&list=RD8fYBnwVEdx8', 'https://youtu.be/8fYBnwVEdx8?t=3', 'https://m.youtube.com/shorts/8fYBnwVEdx8', 'https://music.youtube.com/watch?v=8fYBnwVEdx8']) expect(youtubeId(u)).toBe('8fYBnwVEdx8');
    for (const u of ['https://youtube.com/playlist?list=PL1', 'https://evil.example/watch?v=8fYBnwVEdx8', 'nonsense']) expect(youtubeId(u)).toBeNull();
    expect(smallThumbnail('https://i.ytimg.com/vi_webp/8fYBnwVEdx8/maxresdefault.webp')).toBe('https://i.ytimg.com/vi/8fYBnwVEdx8/mqdefault.jpg');
    expect(smallThumbnail('https://other.site/a.jpg')).toBe('https://other.site/a.jpg');
  });
  it('makes safe Windows names', () => {
    expect(safeName('AC/DC: "Live" <4K>?*|x')).toBe("AC-DC - 'Live' -4K- - x");
    expect(safeName('CON')).toBe('_CON');
    expect(safeName('nul.txt')).toBe('_nul.txt');
    expect(safeName('...')).toBe('Untitled');
    expect(safeName('  end. . ')).toBe('end');
    expect(safeName('a\u202Egpj.exe')).toBe('agpj.exe');
    expect(safeName('👨‍👩‍👧'.repeat(50), 20)).toBe('👨‍👩‍👧'.repeat(2));
    expect(safeName('- dash')).toBe('- dash');
  });
  it('formats numbers', () => {
    expect([formatBytes(999), formatBytes(1536), formatBytes(1.2 * 1024 ** 3), formatBytes(1023.9 * 1024 ** 2)]).toEqual(['999 B', '2 KB', '1.20 GB', '1.00 GB']);
    expect([formatDuration(59.6), formatDuration(3725)]).toEqual(['1:00', '1:02:05']);
  });
});

describe('error messages', () => {
  it('says a download can continue when something outside ended it', () => {
    expect(classifyError('WARNING: noise\nyt-dlp exited with code 1').code).toBe('interrupted');
    expect(classifyError('ERROR: HTTP Error 403: Forbidden\nyt-dlp exited with code 1').code).toBe('forbidden');
  });
  it.each([
    ['ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate', 'age'],
    ['ERROR: [youtube] x: Sign in to confirm you’re not a bot', 'bot'],
    ['ERROR: [youtube] x: Private video. Sign in if you have been granted access', 'private'],
    ['ERROR: [youtube] x: Video unavailable. The uploader has not made this video available in your country', 'region'],
    ['ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader', 'gone'],
    ['ERROR: [youtube] x: Premieres in 3 hours', 'premiere'],
    ['ERROR: [youtube] x: Join this channel to get access to members-only content', 'members'],
    ['ERROR: unable to download video data: HTTP Error 403: Forbidden', 'forbidden'],
    ["ERROR: [youtube] x: Unable to download API page: (<HTTPSConnection>, 'Connection to www.youtube.com timed out.')", 'offline'],
    ['ERROR: unable to write data: [Errno 28] No space left on device', 'disk-full'],
    ['ERROR: something new', 'unknown'],
  ])('%s', (text, code) => expect(classifyError(`WARNING: noise\n${text}`).code).toBe(code));
});
