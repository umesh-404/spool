# Spool

A Windows app that saves online videos in the best quality they come in. Paste a link, see every quality on offer from
144p to 8K HDR, and choose what to keep. Built on [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [FFmpeg](https://ffmpeg.org).

## What it does

- **Every quality and format.** Pick a picture quality and file type (MKV, MP4, H.264-only MP4, WebM), save just the audio
  (original, MP3 320, M4A, Opus, FLAC, WAV), or choose the site's exact streams yourself.
- **No quality lost.** Video is never re-encoded. Audio is converted only if you choose a format the site doesn't have.
- **Playlists and channels**, with numbering, a folder of their own, and a tick box for each video.
- **Subtitles, chapters, cover images** and dubbed audio tracks, plus optional sponsor removal through
  [SponsorBlock](https://sponsor.ajay.app).
- **A queue you can trust.** Pause, resume, or quit partway and carry on later. Existing files are never overwritten.
  Each finished file is opened and measured, and the app shows what you really got.
- **Keeps working.** The download engine updates itself daily, checks the download's checksum, and test-runs the new
  version before switching to it.

Other sites that yt-dlp supports generally work too.

## Install

Spool runs on 64-bit Windows 10 and 11. Download the installer from the
[latest release](https://github.com/umesh-404/spool/releases/latest) and run it, or [build it yourself](#build-it-yourself). You
can install it just for yourself, which needs no administrator rights, or for everyone on the PC.

The installer isn't code-signed, so Windows SmartScreen may warn about an unknown publisher. Choose **More info**, then
**Run anyway**, if you trust where you got it.

### If downloads time out but your browser works

Some antivirus firewalls silently hold a new program's connections without showing anything. Spool detects this and tells
you. Restarting Windows may clear it. Otherwise, allow these in your security software, inside the folder where Spool is
installed:

- `resources\bin\yt-dlp\yt-dlp.exe`, which does the downloading
- `Spool.exe`, which loads preview pictures and checks for engine updates

An engine update is a new program too, so Spool keeps using the old version until the new one can get online.

## Limits

- Live streams can be saved once they have ended, not while they are running.
- Copy-protected (DRM) video can't be saved.
- Age-restricted, private and members-only videos need an account. Settings accepts sign-in cookies from Firefox or a
  `cookies.txt` file. Chrome and Edge encrypt theirs so other programs can't read them. Sites may suspend accounts used
  for downloading, so use a spare one.
- Very long channels show their first 2,000 videos.

## Build it yourself

You need Node.js 24 and pnpm 11 on Windows.

```powershell
pnpm install
pnpm tools
pnpm dist
```

`pnpm tools` fetches yt-dlp, FFmpeg and Deno at the versions pinned in `scripts/tools.lock.json` and rejects any file whose
SHA-256 doesn't match. The installer is written to `release/`.

| Command | What it does |
| --- | --- |
| `pnpm start` | Builds and runs the app |
| `pnpm check` | Type-checks everything |
| `pnpm test` | Unit tests |
| `pnpm test:integration` | Real yt-dlp and FFmpeg against a local video server |
| `pnpm test:e2e` | Drives the real app window |
| `node scripts/smoke.mjs video` | Drives the packaged app against real YouTube (also `playlist`, `update`) |

### How it fits together

| Folder | Contents |
| --- | --- |
| `src/shared` | Format selection, file naming and error messages. Pure functions, no I/O |
| `src/main` | The app process: runs yt-dlp, the queue, settings, engine updates |
| `src/renderer` | The window, in Preact. Sandboxed, and can only ask the app process for a fixed list of actions |

yt-dlp needs a JavaScript runtime to read YouTube's player, which is why Deno is included. Without it, YouTube offers fewer
qualities.

## Your responsibility

Download only what you have the right to: your own videos, freely licensed work, or where the law or the owner allows it.
YouTube's terms restrict downloading outside its own features. Spool is not affiliated with YouTube or Google.

## License

[MIT](LICENSE). The bundled programs have their own licenses, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
