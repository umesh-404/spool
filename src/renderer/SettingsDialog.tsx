import { forwardRef } from 'preact/compat';
import { useState } from 'preact/hooks';
import { audioName } from '../shared/formats';
import type { AudioTarget, CookieSource, EngineStatus, NamePattern, Settings, VideoContainer } from '../shared/types';
import { CloseIcon } from './icons';
import { Check } from './VideoView';

interface Props {
  settings: Settings;
  engine: EngineStatus;
  onChange: (s: Settings) => void;
}

const SPEEDS = [0, 512, 1024, 2048, 5120, 10240, 25600];

export const SettingsDialog = forwardRef<HTMLDialogElement, Props>(({ settings: s, engine, onChange }, ref) => {
  const [proxyError, setProxyError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const save = async (patch: Partial<Settings>): Promise<string | null> => {
    const r = await window.spool.setSettings(patch);
    if (r.ok) onChange(r.value);
    return r.ok ? null : r.error.message;
  };
  const chooseFolder = async () => {
    const outputDir = await window.spool.pickFolder();
    if (outputDir) await save({ outputDir });
  };
  const chooseCookies = async (type: CookieSource['type']) => {
    if (type !== 'file') return void save({ cookies: { type } });
    const path = await window.spool.pickCookieFile();
    // Re-applying the current value puts the menu back if the file picker was cancelled.
    if (path) await save({ cookies: { type: 'file', path } });
    else onChange({ ...s });
  };
  const speeds = SPEEDS.includes(s.speedLimit) ? SPEEDS : [...SPEEDS, s.speedLimit].sort((a, b) => a - b);

  return (
    <dialog ref={ref} class="settings" aria-labelledby="settings-title" {...{ closedby: 'any' }}>
      <header>
        <h1 id="settings-title">Settings</h1>
        <form method="dialog"><button class="icon-button" aria-label="Close settings"><CloseIcon /></button></form>
      </header>
      <div class="settings-body">
        <section>
          <h2>Saving</h2>
          <div class="setting">
            <span id="folder-label">Download folder</span>
            <div class="folder"><output aria-labelledby="folder-label" title={s.outputDir}>{s.outputDir}</output><button type="button" class="button" onClick={() => void chooseFolder()}>Change</button></div>
          </div>
          <Choice label="File names" value={s.naming} onChange={(naming) => save({ naming: naming as NamePattern })} options={[['title-quality', 'Title [2160p60]'], ['title', 'Title'], ['channel-title', 'Channel - Title']]} />
          <Choice label="Usual video type" value={s.container} onChange={(c) => save({ container: c as VideoContainer })} options={[['mkv', 'MKV, best quality'], ['mp4', 'MP4'], ['h264', 'MP4, H.264 only'], ['webm', 'WebM']]} />
          <Choice label="Usual audio type" value={s.audioTarget} onChange={(a) => save({ audioTarget: a as AudioTarget })} options={Object.entries(audioName)} />
          <div class="setting">
            <span>Usually include</span>
            <div class="stack">
              <Check checked={s.metadata} onChange={(metadata) => void save({ metadata })}>Title, channel and chapters</Check>
              <Check checked={s.cover} onChange={(cover) => void save({ cover })}>Cover image</Check>
              <Check checked={s.removeSponsors} onChange={(removeSponsors) => void save({ removeSponsors })}>Cut out sponsor segments on YouTube, using SponsorBlock</Check>
            </div>
          </div>
        </section>

        <section>
          <h2>Downloading</h2>
          <Choice label="Downloads at once" value={String(s.concurrent)} onChange={(v) => save({ concurrent: Number(v) })} options={[1, 2, 3, 4, 5].map((n) => [String(n), String(n)])} />
          <Choice label="Speed limit for each" value={String(s.speedLimit)} onChange={(v) => save({ speedLimit: Number(v) })} options={speeds.map((k) => [String(k), !k ? 'No limit' : k >= 1024 ? `${k / 1024} MB/s` : `${k} KB/s`])} />
          <label class="setting">
            <span>Proxy</span>
            <div class="stack">
              <input
                type="text"
                placeholder="None"
                defaultValue={s.proxy}
                spellcheck={false}
                aria-invalid={!!proxyError}
                aria-describedby={proxyError ? 'proxy-error' : undefined}
                onChange={(e) => void save({ proxy: e.currentTarget.value.trim() }).then(setProxyError)}
              />
              {proxyError && <small id="proxy-error" class="field-error">{proxyError}</small>}
            </div>
          </label>
        </section>

        <section>
          <h2>Sign-in</h2>
          <Choice label="Use an account" value={s.cookies.type} onChange={(t) => chooseCookies(t as CookieSource['type'])} options={[['none', 'No account'], ['firefox', 'From Firefox'], ['file', 'From a cookies.txt file']]} />
          {s.cookies.type === 'file' && <p class="hint wrap">{s.cookies.path}</p>}
          <p class="hint">Only needed for age-restricted, private or members-only videos. Sites can suspend accounts used for downloading, so prefer a spare one. Chrome and Edge lock their cookies, so they can’t be used directly.</p>
        </section>

        <section>
          <h2>Download engine</h2>
          <div class="setting">
            <span>yt-dlp</span>
            <div class="stack">
              <div class="folder"><output>{engine.version ?? 'Starting'}</output><button type="button" class="button" disabled={engine.updating} onClick={() => void window.spool.updateEngine().then((r) => r.message && setNote(r.message))}>{engine.updating ? 'Updating' : 'Check for updates'}</button></div>
              <small role="status">{engine.updating ? '' : (note ?? engine.message)}</small>
            </div>
          </div>
          <Choice label="Version to use" value={s.channel} onChange={(c) => save({ channel: c as Settings['channel'] })} options={[['stable', 'Stable'], ['nightly', 'Nightly, fixes arrive sooner']]} />
          <div class="setting"><span /><Check checked={s.autoUpdate} onChange={(autoUpdate) => void save({ autoUpdate })}>Update automatically once a day</Check></div>
          <p class="hint">Sites change often. If downloads stop working, update this first.</p>
        </section>

        <section>
          <h2>Appearance</h2>
          <Choice label="Theme" value={s.theme} onChange={(t) => save({ theme: t as Settings['theme'] })} options={[['system', 'Match Windows'], ['light', 'Light'], ['dark', 'Dark']]} />
        </section>
      </div>
    </dialog>
  );
});

function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => unknown }) {
  return (
    <label class="setting">
      <span>{label}</span>
      <select value={value} onChange={(e) => void onChange(e.currentTarget.value)}>
        <button type="button"><selectedcontent /></button>
        {options.map(([v, name]) => <option key={v} value={v}><b>{name}</b></option>)}
      </select>
    </label>
  );
}
