import { useState } from 'preact/hooks';
import type { VideoChoice } from '../shared/formats';

const MAX_W = 400;
const MAX_H = 225;

/**
 * The picture drawn at its true relative size inside the largest quality available,
 * so choosing 720p visibly shows how much of a 2160p picture you'd be getting.
 */
export function Stage({ src, choices, selected }: { src: string | null; choices: VideoChoice[]; selected: VideoChoice | null }) {
  const [failed, setFailed] = useState(false);
  const top = choices[0];
  const ratio = top?.video.width && top.video.height ? top.video.width / top.video.height : 16 / 9;
  const width = Math.min(MAX_W, MAX_H * ratio);
  const height = width / ratio;
  const scaleOf = (c: VideoChoice) =>
    top?.video.width && c.video.width ? Math.min(1, c.video.width / top.video.width) : top?.res && c.res ? Math.min(1, c.res / top.res) : 1;
  const scale = selected ? scaleOf(selected) : 1;
  const frames = [...new Set(choices.map(scaleOf))].filter((s) => s < 1 && s >= scale);
  const { width: w, height: h } = selected?.video ?? {};
  return (
    <figure class="stage" style={{ width: `${width}px`, height: `${height}px` }}>
      <div class="picture" style={{ transform: `scale(${scale})` }}>
        {src && !failed ? <img src={src} alt="" draggable={false} referrerpolicy="no-referrer" onError={() => setFailed(true)} /> : <span class="no-picture" />}
      </div>
      {frames.map((s) => (
        <span key={s} class="frame" style={{ width: `${s * 100}%`, height: `${s * 100}%` }} />
      ))}
      {w && h && <figcaption>{w} × {h}{scale < 1 && top?.video.width ? ` of ${top.video.width} × ${top.video.height}` : ''}</figcaption>}
    </figure>
  );
}
