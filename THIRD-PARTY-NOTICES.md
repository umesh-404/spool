# Third-party software

Spool's own code is under the MIT License. The installer also includes these separate programs, which Spool starts as
independent processes and does not modify or link to.

| Program | Version | License | Source |
| --- | --- | --- | --- |
| yt-dlp | 2026.12.12 | Unlicense. The Windows build bundles other components, listed in [its notices](https://github.com/yt-dlp/yt-dlp/blob/2026.12.12/THIRD_PARTY_LICENSES.txt) | https://github.com/yt-dlp/yt-dlp |
| FFmpeg and FFprobe | 9.1, gyan.dev "essentials" build | GNU GPL v3, full text in `FFMPEG-LICENSE.txt` | https://github.com/FFmpeg/FFmpeg/tree/n9.1, build details at https://www.gyan.dev/ffmpeg/builds/ |
| Deno | 2.9.10 | MIT | https://github.com/denoland/deno |
| Electron | 45.8.2 | MIT, with Chromium's licenses in `LICENSES.chromium.html` | https://github.com/electron/electron |

Bundled into the interface: Preact (MIT) and the Archivo typeface (SIL Open Font License 1.1).

If you redistribute the installer, the GPL requires you to keep offering FFmpeg's source code alongside it.
