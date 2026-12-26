import { memo } from 'preact/compat';
import { useCallback, useMemo, useState } from 'preact/hooks';
import { audioName, containerName } from '../shared/formats';
import { formatDuration } from '../shared/text';
import type { JobRequest, PlaylistEntry, PlaylistInfo, Selection, Settings, VideoContainer } from '../shared/types';
import { Check } from './VideoView';

const LIMITS = [null, 2160, 1440, 1080, 720, 480] as const;

export function PlaylistView({ info, settings, onAdd }: { info: PlaylistInfo; settings: Settings; onAdd: (r: JobRequest[]) => Promise<boolean> }) {
  const available = useMemo(() => info.entries.filter((e) => e.available), [info]);
  const [picked, setPicked] = useState(() => new Set(available.map((e) => e.url)));
  const [quality, setQuality] = useState('best');
  const [container, setContainer] = useState<VideoContainer>(settings.container);
  const [folder, setFolder] = useState(true);
  const [numbered, setNumbered] = useState(true);
  const [added, setAdded] = useState(false);

  const audio = quality === 'audio';
  const maxRes = audio || quality === 'best' ? null : Number(quality);
  const count = available.filter((e) => picked.has(e.url)).length;
  const toggle = useCallback(
    (url: string, on: boolean) =>
      setPicked((p) => {
        const next = new Set(p);
        if (on) next.add(url);
        else next.delete(url);
        return next;
      }),
    [],
  );

  const download = async () => {
    const selection: Selection = audio ? { kind: 'audio', target: settings.audioTarget, audio: null } : { kind: 'video', container, video: null, audio: null, maxRes };
    const label = audio ? audioName[settings.audioTarget] : `${maxRes ? `Up to ${maxRes}p` : 'Best quality'}, ${containerName[container]}`;
    const ok = await onAdd(
      info.entries.flatMap((e, i) =>
        !e.available || !picked.has(e.url)
          ? []
          : [{
              url: e.url, title: e.title, channel: e.channel, thumbnail: e.thumbnail, duration: e.duration, selection, label, expectedBytes: null,
              extras: { subtitles: [], subtitleMode: 'embed' as const, cover: settings.cover, metadata: settings.metadata, removeSponsors: settings.removeSponsors },
              playlist: { title: info.title, index: i + 1, total: info.entries.length, numbered, folder },
            }],
      ),
    );
    if (!ok) return;
    setAdded(true);
    setTimeout(() => setAdded(false), 1800);
  };

  return (
    <div class="media">
      <div class="media-scroll">
        <section class="playlist-head">
          <h2>{info.title}</h2>
          <ul class="meta">
            {info.channel && <li>{info.channel}</li>}
            <li>{info.entries.length === 1 ? '1 video' : `${info.entries.length} videos`}</li>
          </ul>
          {info.truncated && <p class="notice">Only the first {info.entries.length} videos are shown.</p>}
        </section>
        <div class="fields">
          <label class="field">
            <span>Quality</span>
            <select value={quality} onChange={(e) => setQuality(e.currentTarget.value)}>
              <button type="button"><selectedcontent /></button>
              {LIMITS.map((l) => <option key={l} value={l ?? 'best'}><b>{l ? `Up to ${l}p` : 'Best available'}</b></option>)}
              <option value="audio"><b>Audio only</b> <small>{audioName[settings.audioTarget]}</small></option>
            </select>
          </label>
          {!audio && (
            <label class="field">
              <span>File type</span>
              <select value={container} onChange={(e) => setContainer(e.currentTarget.value as VideoContainer)}>
                <button type="button"><selectedcontent /></button>
                {(['mkv', 'mp4', 'h264', 'webm'] as const).map((c) => <option key={c} value={c}><b>{containerName[c]}</b></option>)}
              </select>
            </label>
          )}
        </div>
        <section class="extras" aria-label="File options">
          <Check checked={folder} onChange={setFolder}>Save in a folder named after the playlist</Check>
          <Check checked={numbered} onChange={setNumbered}>Number files in playlist order</Check>
        </section>
        <div class="playlist-all">
          <label class="check">
            <input
              type="checkbox"
              checked={count === available.length && count > 0}
              ref={(el) => { if (el) el.indeterminate = count > 0 && count < available.length; }}
              onChange={(e) => setPicked(new Set(e.currentTarget.checked ? available.map((x) => x.url) : []))}
            />
            <span>Select all</span>
          </label>
          <span>{count} selected</span>
        </div>
        <ol class="entries">
          {info.entries.map((e, i) => <Row key={e.url} entry={e} number={i + 1} checked={e.available && picked.has(e.url)} onToggle={toggle} />)}
        </ol>
      </div>
      <footer class="commit">
        <p>{count ? <strong>{count === 1 ? '1 video' : `${count} videos`}</strong> : 'Select at least one video.'}</p>
        <button type="button" class="button primary large" disabled={!count} onClick={() => void download()}>{added ? 'Added to downloads' : 'Download'}</button>
      </footer>
    </div>
  );
}

/** Ticking one box redraws one row, however long the playlist is. */
const Row = memo(function Row({ entry: e, number, checked, onToggle }: { entry: PlaylistEntry; number: number; checked: boolean; onToggle: (url: string, on: boolean) => void }) {
  return (
    <li>
      <label class={e.available ? '' : 'off'}>
        <input type="checkbox" checked={checked} disabled={!e.available} onChange={(ev) => onToggle(e.url, ev.currentTarget.checked)} />
        <span class="n">{number}</span>
        <span class="entry-title">{e.title}</span>
        <span class="n">{formatDuration(e.duration)}</span>
      </label>
    </li>
  );
});
