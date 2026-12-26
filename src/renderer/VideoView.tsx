import { useMemo, useState } from 'preact/hooks';
import { audioChoice, audioLanguages, audioName, codecName, containerName, hasAudio, qualityLabel, videoChoices, type VideoChoice } from '../shared/formats';
import { formatBytes, formatDuration } from '../shared/text';
import type { AudioTarget, Extras, JobRequest, Selection, Settings, Stream, VideoContainer, VideoInfo } from '../shared/types';
import { Stage } from './Stage';

type Mode = 'video' | 'audio' | 'exact';
const CONTAINERS: { value: VideoContainer; name: string; hint: string }[] = [
  { value: 'mkv', name: 'MKV', hint: 'Best picture and sound, untouched' },
  { value: 'mp4', name: 'MP4', hint: 'Best picture, with sound most devices play' },
  { value: 'h264', name: 'MP4, H.264 only', hint: 'Plays on nearly everything, usually up to 1080p' },
  { value: 'webm', name: 'WebM', hint: 'Open formats only' },
];
const AUDIO: { value: AudioTarget; hint: string }[] = [
  { value: 'original', hint: 'Exactly as published, no quality lost' },
  { value: 'mp3', hint: '320 kbps, plays everywhere' },
  { value: 'm4a', hint: 'Good for Apple devices' },
  { value: 'opus', hint: 'Best quality for its size' },
  { value: 'flac', hint: 'For editing. Larger, but no better than the original' },
  { value: 'wav', hint: 'For editing. Largest, no cover image' },
];

export const size = (bytes: number | null, exact = true) => (bytes ? `${exact ? '' : 'about '}${formatBytes(bytes)}` : '');

function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(undefined, { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

interface Props {
  info: VideoInfo;
  settings: Settings;
  onAdd: (requests: JobRequest[]) => Promise<boolean>;
  onOpenPlaylist: (url: string) => void;
}

export function VideoView({ info, settings, onAdd, onOpenPlaylist }: Props) {
  const everything = useMemo(() => videoChoices(info, 'mkv'), [info]);
  const [mode, setMode] = useState<Mode>(everything.length ? 'video' : 'audio');
  const [container, setContainer] = useState<VideoContainer>(() => (videoChoices(info, settings.container).length ? settings.container : 'mkv'));
  const [language, setLanguage] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [target, setTarget] = useState<AudioTarget>(settings.audioTarget);
  const [exact, setExact] = useState<{ video: string | null; audio: string | null }>({ video: null, audio: null });
  const [extras, setExtras] = useState<Extras>({ subtitles: [], subtitleMode: 'embed', cover: settings.cover, metadata: settings.metadata, removeSponsors: settings.removeSponsors });
  const [added, setAdded] = useState(false);

  const choices = useMemo(() => videoChoices(info, container, language), [info, container, language]);
  const offered = useMemo(() => new Set(CONTAINERS.map((c) => c.value).filter((c) => videoChoices(info, c).length)), [info]);
  const languages = useMemo(() => audioLanguages(info.streams), [info]);
  const chosen = choices.find((c) => c.key === key) ?? choices[0] ?? null;
  const audio = audioChoice(info, target, language);
  const exactStreams = info.streams.filter((s) => s.id === exact.video || s.id === exact.audio);

  const plan = ((): { selection: Selection; label: string; bytes: number | null; exact: boolean } | null => {
    if (mode === 'video' && chosen) {
      return {
        selection: { kind: 'video', container, video: chosen.video.id, audio: chosen.audio?.id ?? null, maxRes: chosen.res },
        label: `${chosen.key}, ${containerName[container]}`,
        bytes: chosen.bytes,
        exact: chosen.bytesExact,
      };
    }
    if (mode === 'audio' && hasAudio(info)) {
      return { selection: { kind: 'audio', target, audio: audio.source?.id ?? null }, label: audioName[target], bytes: audio.bytes, exact: !audio.converted && !!audio.source?.bytesExact };
    }
    if (mode === 'exact' && exactStreams.length) {
      const bytes = exactStreams.every((s) => s.bytes) ? exactStreams.reduce((n, s) => n + s.bytes!, 0) : null;
      return {
        selection: { kind: 'exact', ...exact },
        label: exactStreams.map((s) => (s.kind === 'audio' ? codecName(s.acodec) : `${qualityLabel(s)} ${codecName(s.vcodec)}`)).join(' + '),
        bytes,
        exact: exactStreams.every((s) => s.bytesExact),
      };
    }
    return null;
  })();

  const download = async () => {
    if (!plan) return;
    const ok = await onAdd([
      { url: info.url, title: info.title, channel: info.channel, thumbnail: info.thumbnail, duration: info.duration, selection: plan.selection, extras, label: plan.label, expectedBytes: plan.bytes, playlist: null },
    ]);
    if (!ok) return;
    setAdded(true);
    setTimeout(() => setAdded(false), 1800);
  };

  const meta = [info.channel, formatDuration(info.duration), info.uploadDate && uploadDate(info.uploadDate)].filter(Boolean);
  const hidden = everything.length - choices.length;
  const set = (patch: Partial<Extras>) => setExtras((e) => ({ ...e, ...patch }));

  return (
    <div class="media">
      <div class="media-scroll">
        <section class="media-head">
          <Stage src={info.thumbnail} choices={mode === 'video' ? choices : []} selected={mode === 'video' ? chosen : null} />
          <div class="media-title">
            <h2>{info.title}</h2>
            <ul class="meta">{meta.map((m) => <li key={m}>{m}</li>)}</ul>
            {info.playlistUrl && <button type="button" class="text-button" onClick={() => onOpenPlaylist(info.playlistUrl!)}>Open the whole playlist</button>}
            {info.warning && <p class="notice">{info.warning}</p>}
          </div>
        </section>

        {info.live !== 'no' ? (
          <section class="live">
            <h3>{info.live === 'live' ? 'This is live right now' : 'This hasn’t started yet'}</h3>
            <p>
              {info.live === 'live'
                ? 'Spool saves finished broadcasts. Open this link again once the stream has ended.'
                : info.startsAt
                  ? `It’s due to start ${new Date(info.startsAt * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. Open this link again after it ends.`
                  : 'Open this link again after it ends.'}
            </p>
          </section>
        ) : (
          <>
            <fieldset class="modes">
              <legend class="visually-hidden">What to save</legend>
              {([['video', 'Video', everything.length > 0], ['audio', 'Audio only', hasAudio(info)], ['exact', 'All streams', true]] as const).map(([value, label, available]) => (
                <label key={value}>
                  <input type="radio" name="mode" checked={mode === value} disabled={!available} onChange={() => setMode(value)} />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>

            {mode === 'video' && (
              <>
                <div class="fields">
                  <label class="field">
                    <span>File type</span>
                    <select value={container} onChange={(e) => setContainer(e.currentTarget.value as VideoContainer)}>
                      <button type="button"><selectedcontent /></button>
                      {CONTAINERS.map((c) => (
                        <option key={c.value} value={c.value} disabled={!offered.has(c.value)}>
                          <b>{c.name}</b> <small>{c.hint}</small>
                        </option>
                      ))}
                    </select>
                  </label>
                  <LanguageField languages={languages} value={language} onChange={setLanguage} />
                </div>
                <QualityList choices={choices} selected={chosen?.key ?? null} onSelect={setKey} />
                {hidden > 0 && (
                  <p class="hint">
                    {hidden === 1 ? '1 quality isn’t' : `${hidden} qualities aren’t`} available as {containerName[container]}. <button type="button" class="text-button" onClick={() => setContainer('mkv')}>Show all in MKV</button>
                  </p>
                )}
              </>
            )}

            {mode === 'audio' && (
              <>
                {languages.length > 0 && <div class="fields"><LanguageField languages={languages} value={language} onChange={setLanguage} /></div>}
                <div class="rows" role="radiogroup" aria-label="Audio format">
                  {AUDIO.map((a) => {
                    const c = audioChoice(info, a.value, language);
                    return (
                      <label class="row" key={a.value}>
                        <input type="radio" name="audio" checked={target === a.value} onChange={() => setTarget(a.value)} />
                        <strong>{audioName[a.value]}</strong>
                        <span class="row-detail">{a.value === 'original' && c.source ? `${sourceText(c.source)}. ${a.hint}` : a.hint}</span>
                        <span class="row-size">{size(c.bytes, !c.converted && !!c.source?.bytesExact)}</span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}

            {mode === 'exact' && <StreamTables streams={info.streams} value={exact} onChange={setExact} />}

            <ExtrasPanel info={info} mode={mode} container={container} target={target} extras={extras} onChange={set} />
          </>
        )}
      </div>

      {info.live === 'no' && (
        <footer class="commit">
          <p>{plan ? <><strong>{plan.label}</strong>{plan.bytes ? <span>{size(plan.bytes, plan.exact)}</span> : null}</> : mode === 'exact' ? 'Choose a video stream, an audio stream, or one of each.' : 'Nothing here can be saved this way.'}</p>
          <button type="button" class="button primary large" disabled={!plan} onClick={() => void download()}>{added ? 'Added to downloads' : 'Download'}</button>
        </footer>
      )}
    </div>
  );
}

const sourceText = (s: Stream) => [codecName(s.acodec), s.kbps ? `${Math.round(s.kbps)} kbps` : ''].filter(Boolean).join(' ');

function uploadDate(d: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(d);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(undefined, { dateStyle: 'medium' }) : null;
}

function LanguageField({ languages, value, onChange }: { languages: { code: string; original: boolean }[]; value: string | null; onChange: (code: string | null) => void }) {
  if (!languages.length) return null;
  return (
    <label class="field">
      <span>Spoken language</span>
      <select value={value ?? languages[0]!.code} onChange={(e) => onChange(e.currentTarget.value)}>
        <button type="button"><selectedcontent /></button>
        {languages.map((l) => (
          <option key={l.code} value={l.code}><b>{languageName(l.code)}</b> <small>{l.original ? 'Original' : 'Dubbed'}</small></option>
        ))}
      </select>
    </label>
  );
}

function QualityList({ choices, selected, onSelect }: { choices: VideoChoice[]; selected: string | null; onSelect: (key: string) => void }) {
  return (
    <div class="rows" role="radiogroup" aria-label="Picture quality">
      {choices.map((c) => (
        <label class="row" key={c.key}>
          <input type="radio" name="quality" checked={selected === c.key} onChange={() => onSelect(c.key)} />
          <strong>{c.key}</strong>
          <span class="row-detail">{[codecName(c.video.vcodec), c.audio ? `${codecName(c.audio.acodec)} sound` : c.video.kind === 'both' ? '' : 'no sound'].filter((t) => t && t !== 'Unknown').join(', ')}</span>
          <span class="row-size">{size(c.bytes, c.bytesExact)}</span>
        </label>
      ))}
    </div>
  );
}

function StreamTables({ streams, value, onChange }: { streams: Stream[]; value: { video: string | null; audio: string | null }; onChange: (v: { video: string | null; audio: string | null }) => void }) {
  const video = streams.filter((s) => s.kind !== 'audio').reverse();
  const audio = streams.filter((s) => s.kind === 'audio').reverse();
  const complete = video.find((s) => s.id === value.video)?.kind === 'both';
  const table = (title: string, list: Stream[], slot: 'video' | 'audio') =>
    list.length > 0 && (
      <table class="streams">
        <caption>{title}</caption>
        <thead><tr><th scope="col"><span class="visually-hidden">Choose</span></th><th scope="col">Quality</th><th scope="col">Codec</th><th scope="col">Type</th><th scope="col" class="n">Bitrate</th><th scope="col" class="n">Size</th><th scope="col">ID</th></tr></thead>
        <tbody>
          {list.map((s) => {
            const checked = value[slot] === s.id;
            const quality = s.kind === 'audio' ? [s.language && languageName(s.language), s.channels && s.channels > 2 ? 'surround' : '', /drc/i.test(s.id) ? 'even volume' : ''].filter(Boolean).join(', ') || 'Audio' : qualityLabel(s);
            const toggle = () => onChange(checked ? { ...value, [slot]: null } : slot === 'video' ? { video: s.id, audio: s.kind === 'both' ? null : value.audio } : { video: complete ? null : value.video, audio: s.id });
            return (
              <tr key={s.id} class={checked ? 'on' : ''} onClick={toggle}>
                <td><input type="checkbox" checked={checked} aria-label={`${quality}, ${s.id}`} onClick={(e) => e.stopPropagation()} onChange={toggle} /></td>
                <td>{quality}{s.kind === 'both' ? ' with sound' : ''}</td>
                <td>{[s.vcodec, s.acodec].filter(Boolean).map(codecName).join(' + ') || 'Unknown'}</td>
                <td>{s.ext}</td>
                <td class="n">{s.kbps ? `${Math.round(s.kbps)} kbps` : ''}</td>
                <td class="n">{size(s.bytes, s.bytesExact)}</td>
                <td>{s.id}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  return (
    <div class="tables">
      <p class="hint">These are the site’s own files, saved as they are. Pick one video and one audio stream to have them joined.</p>
      {table('Video streams', video, 'video')}
      {table('Audio streams', audio, 'audio')}
    </div>
  );
}

function ExtrasPanel({ info, mode, container, target, extras, onChange }: { info: VideoInfo; mode: Mode; container: VideoContainer; target: AudioTarget; extras: Extras; onChange: (p: Partial<Extras>) => void }) {
  const coverFits = mode === 'video' ? container !== 'webm' : mode === 'audio' && target !== 'wav';
  const toggle = (code: string, on: boolean) => onChange({ subtitles: on ? [...extras.subtitles, code] : extras.subtitles.filter((c) => c !== code) });
  const count = extras.subtitles.length;
  return (
    <section class="extras" aria-label="Extras">
      <Check checked={extras.metadata} onChange={(metadata) => onChange({ metadata })}>{info.hasChapters ? 'Title, channel and chapters' : 'Title and channel'}</Check>
      <Check checked={extras.cover && coverFits} disabled={!coverFits} onChange={(cover) => onChange({ cover })}>Cover image</Check>
      {info.isYouTube && mode !== 'exact' && <Check checked={extras.removeSponsors} onChange={(removeSponsors) => onChange({ removeSponsors })}>Cut out sponsor segments</Check>}
      {mode !== 'audio' && info.subtitles.length > 0 && (
        <>
          <button type="button" class="button quiet subs-button" popovertarget="subs">{count ? `Subtitles: ${count} chosen` : 'Add subtitles'}</button>
          <div id="subs" popover="auto" class="subs">
            <h3>Subtitles</h3>
            <div class="subs-list">
              {info.subtitles.map((t) => (
                <Check key={t.code} checked={extras.subtitles.includes(t.code)} onChange={(on) => toggle(t.code, on)}>{t.name}{t.auto ? <small> automatic</small> : null}</Check>
              ))}
            </div>
            {mode === 'video' && (
              <fieldset>
                <legend class="visually-hidden">Where to put subtitles</legend>
                <label><input type="radio" name="submode" checked={extras.subtitleMode === 'embed'} onChange={() => onChange({ subtitleMode: 'embed' })} /> Inside the video file</label>
                <label><input type="radio" name="submode" checked={extras.subtitleMode === 'files'} onChange={() => onChange({ subtitleMode: 'files' })} /> As separate .srt files</label>
              </fieldset>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export function Check({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (on: boolean) => void; children: preact.ComponentChildren }) {
  return (
    <label class="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span>{children}</span>
    </label>
  );
}
