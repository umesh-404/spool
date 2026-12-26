// Draws build/icon.ico from the same two-frame mark used in the app. Run with: pnpm icon
import { app, BrowserWindow } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SIZES = [256, 128, 64, 48, 32, 24, 16];
const svg = (s) => {
  const w = s <= 32 ? 1.6 : 1.1;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${s}" height="${s}"><rect width="24" height="24" rx="4" fill="#1d2733"/><path d="M4 6h16v12H4z" fill="none" stroke="#e8edf2" stroke-width="${w}"/><path d="M4 10h10v8H4z" fill="#f5c518" stroke="#e8edf2" stroke-width="${w}"/></svg>`;
};
app.disableHardwareAcceleration();
// Not a top-level await: Electron only becomes ready once this module has finished loading.
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<canvas></canvas>');
  const images = [];
  for (const s of SIZES) {
    const url = await win.webContents.executeJavaScript(`new Promise((r)=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=c.height=${s};c.getContext('2d').drawImage(i,0,0);r(c.toDataURL('image/png'))};i.src=${JSON.stringify('data:image/svg+xml;base64,' + Buffer.from(svg(s)).toString('base64'))}})`);
    images.push(Buffer.from(url.split(',')[1], 'base64'));
  }
  const head = Buffer.alloc(6 + 16 * SIZES.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(SIZES.length, 4);
  let offset = head.length;
  SIZES.forEach((s, i) => {
    const at = 6 + i * 16;
    head.writeUInt8(s % 256, at);
    head.writeUInt8(s % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(images[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  const out = path.resolve(import.meta.dirname, '..', 'build');
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'icon.ico'), Buffer.concat([head, ...images]));
  app.exit(0);
});
