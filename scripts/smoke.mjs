// Drives the packaged Spool.exe against real YouTube: node scripts/smoke.mjs <video|playlist|update> [screenshot folder]
// Set SPOOL_DEV=1 to drive the development build instead.
// The packaged app refuses Node debugging, so this connects through Chromium's own debugging port instead.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const mode = process.argv[2] ?? 'video';
const root = path.resolve(import.meta.dirname, '..');
// A free port each time: a window left over from an earlier run could still be holding a fixed one.
const port = await new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const data = mkdtempSync(path.join(os.tmpdir(), 'spool-smoke-'));
const out = path.join(root, 'vendor', 'cache', `smoke-${mode}`);
rmSync(out, { recursive: true, force: true });
writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ outputDir: out, channel: mode === 'update' ? 'nightly' : 'stable' }));
const started = Date.now();
const log = (...m) => console.log(`${mode} ${((Date.now() - started) / 1000).toFixed(1)}s`, ...m);
const dev = !!process.env.SPOOL_DEV;
const exe = dev ? path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe') : path.join(root, 'release', 'win-unpacked', 'Spool.exe');
const child = spawn(exe, [...(dev ? [root] : []), `--remote-debugging-port=${port}`], { env: { ...process.env, SPOOL_DATA_DIR: data, SPOOL_NO_UPDATE: '1' }, stdio: 'ignore' });
let browser;
let failed = false;
try {
  for (let i = 0; !browser; i++) browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch((e) => { if (i > 40) throw e; return new Promise((r) => setTimeout(() => r(null), 250)); });
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(50_000);
  await page.locator('.app').waitFor();
  log('window ready');
  if (mode === 'update') {
    const r = await page.evaluate(() => window.spool.updateEngine());
    log(JSON.stringify(r), readdirSync(path.join(data, 'engine')).join(', '));
    if (!/Updated to|latest version|is downloaded/.test(r.message)) throw new Error(r.message);
  }
  const link = mode === 'playlist' ? 'https://www.youtube.com/playlist?list=PLa1F2ddGya_-UvuAqHAksYnB0qL9yWDO6' : mode === 'video' ? 'https://www.youtube.com/watch?v=LXb3EKWsInQ' : 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
  await page.getByLabel('Video or playlist link').fill(link);
  await page.keyboard.press('Enter');
  await page.locator('.commit .primary').waitFor();
  log('link opened:', await page.locator('.media h2').first().innerText());
  let expected = 1;
  if (mode === 'playlist') {
    await page.getByRole('checkbox', { name: 'Select all' }).uncheck();
    const rows = page.locator('.entries input');
    await rows.nth(0).check();
    await rows.nth(1).check();
    await page.locator('.fields select').first().selectOption('480');
    expected = 2;
  }
  if (process.argv[3]) await page.screenshot({ path: path.join(process.argv[3], `packaged-${mode}.png`) });
  await page.locator('.commit .primary').click();
  await page.waitForFunction((n) => document.querySelectorAll('.job.done, .job.failed').length === n, expected, { timeout: mode === 'video' ? 240_000 : 50_000 });
  if (process.argv[3]) await page.screenshot({ path: path.join(process.argv[3], `packaged-${mode}-done.png`) });
  log((await page.locator('.job').allInnerTexts()).join(' || ').replace(/\s*\n+\s*/g, ' | '));
  for (const f of readdirSync(out, { recursive: true })) log('  file:', f, statSync(path.join(out, f)).size);
  failed = (await page.locator('.job.failed').count()) > 0;
} catch (e) {
  failed = true;
  log('FAILED', e.message);
} finally {
  await browser?.close().catch(() => {});
  spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('close', () => {
    try {
      rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {}
    process.exit(failed ? 1 : 0);
  });
}
