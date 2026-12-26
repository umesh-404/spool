import type { JobError } from './types';

interface Rule {
  code: string;
  test: RegExp;
  message: string;
}

// First match wins, so specific causes come before general ones.
const RULES: Rule[] = [
  { code: 'disk-full', test: /no space left|errno 28|not enough space|disk full/i, message: 'The drive is full. Free up some space, then try again.' },
  { code: 'age', test: /confirm your age|age.restricted|inappropriate for some users/i, message: 'This video is age-restricted. In Settings, under Sign-in, choose an account that can watch it.' },
  { code: 'members', test: /members.only|join this channel|available to this channel's members/i, message: 'This video is for channel members only. In Settings, under Sign-in, choose an account that has access.' },
  { code: 'private', test: /private video|video is private|this playlist is private/i, message: 'This is private. If your account can open it, choose that account in Settings, under Sign-in.' },
  { code: 'bot', test: /not a bot|sign in to confirm/i, message: 'YouTube is asking this computer to prove it isn’t a bot. Wait a while, or choose an account in Settings, under Sign-in.' },
  { code: 'rate', test: /http error 429|too many requests|try again later|rate.?limit/i, message: 'The site is limiting requests from your connection. Wait an hour or so, then try again.' },
  { code: 'cookies', test: /could not (find|copy) .*cookie|cookies? database|failed to decrypt|does not look like a netscape|invalid netscape|cookie.*(no such file|permission denied)/i, message: 'The sign-in cookies couldn’t be read. Check the Sign-in choice in Settings.' },
  { code: 'premiere', test: /premieres? in|live event will begin|this live stream (recording )?(will|is not)|offline/i, message: 'This hasn’t been published yet. Try again once it has aired.' },
  { code: 'region', test: /not (made this video )?available in your (country|location|region)|geo.?restrict|blocked it in your country/i, message: 'The uploader doesn’t allow this video in your country.' },
  { code: 'drm', test: /drm.protected|drm protected/i, message: 'This is copy-protected, so it can’t be saved.' },
  { code: 'gone', test: /video (is )?unavailable|has been removed|no longer available|does not exist|account .*terminated|http error (404|410)|content isn.t available/i, message: 'This is unavailable. It may have been removed, or the link may be wrong.' },
  { code: 'unsupported', test: /unsupported url|no video formats found|no media found|is not a valid url/i, message: 'No downloadable video was found at this link.' },
  { code: 'format', test: /requested format is not available/i, message: 'That quality is no longer offered for this video. Open the link again and choose another.' },
  { code: 'folder', test: /permission denied|access is denied|errno 13|eacces|eperm|read-only file system|erofs/i, message: 'The download folder can’t be written to. Choose a different folder in Settings.' },
  { code: 'proxy', test: /proxy/i, message: 'The proxy didn’t respond. Check the proxy address in Settings.' },
  { code: 'offline', test: /getaddrinfo|name resolution|failed to resolve|timed out|connection (refused|reset|aborted)|network is unreachable|unable to connect|remote end closed|winerror 100\d\d|winerror 1006\d/i, message: 'The site couldn’t be reached. Check your internet connection. If your browser works, an antivirus or firewall may be holding Spool.' },
  { code: 'forbidden', test: /http error 403|forbidden/i, message: 'The site refused the download. Update the download engine in Settings, then try again.' },
  { code: 'convert', test: /postprocessing|ffmpeg|conversion failed/i, message: 'The file downloaded but couldn’t be put together. Try a different file type.' },
];

export function classifyError(output: string): JobError {
  const lines = output.split(/\r?\n/).filter(Boolean);
  const errors = lines.filter((l) => /^ERROR:/.test(l));
  // yt-dlp always explains its own failures. Silence means something else ended it.
  if (!errors.length && /exited with code/.test(output)) {
    return { code: 'interrupted', message: 'The download was interrupted. Try again to carry on where it stopped.', detail: lines.slice(-6).join('\n') };
  }
  const detail = (errors.length ? errors : lines.slice(-6)).join('\n').slice(0, 4000);
  for (const rule of RULES) {
    if (rule.test.test(detail)) return { code: rule.code, message: rule.message, detail };
  }
  return { code: 'unknown', message: 'The download failed. Updating the download engine in Settings often fixes this.', detail };
}

/** yt-dlp stopped answering past its own time limits, which a slow or missing connection can't cause. */
export function held(enginePath: string): JobError {
  return {
    code: 'held',
    message: 'Something on this PC is holding Spool’s internet access, so the site never answered. This is usually an antivirus firewall. Restart Windows, or allow yt-dlp.exe in your antivirus, then try again.',
    detail: `Program being held: ${enginePath}`,
  };
}

/** Windows lets a security product hold a program's traffic without telling it, which looks like a timeout. */
export function blockedByFirewall(enginePath: string, detail: string): JobError {
  return {
    code: 'firewall',
    message: 'Your internet works, but the download engine can’t reach it. A firewall or antivirus is probably holding yt-dlp.exe. Allow it there, then try again.',
    detail: `Program to allow: ${enginePath}\n${detail}`,
  };
}
