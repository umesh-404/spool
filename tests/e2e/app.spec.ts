import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PORT } from '../integration/media';

const root = path.resolve(import.meta.dirname, '..', '..');
const link = (mode = '') => `http://127.0.0.1:${PORT}/${mode}film.mpd`;

interface Session { app: ElectronApplication; page: Page; data: string; out: string; restart: () => Promise<Session> }

async function open(data: string): Promise<Session> {
  const out = path.join(data, 'My downloads');
  if (!existsSync(path.join(data, 'settings.json'))) writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ outputDir: out, autoUpdate: false }));
  const env = { ...process.env, SPOOL_DATA_DIR: data, SPOOL_NO_UPDATE: '1' } as Record<string, string>;
  const app = await _electron.launch({ args: ['-r', path.join(import.meta.dirname, 'hidden.cjs'), root], cwd: root, env });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { throw e; });
  await page.locator('.app').waitFor();
  return { app, page, data, out, restart: async () => { await quit(app); return open(data); } };
}
const quit = async (app: ElectronApplication) => {
  const closed = app.waitForEvent('close');
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await closed;
};
const withApp = (name: string, body: (s: Session) => Promise<Session | void>) =>
  test(name, async () => {
    const data = mkdtempSync(path.join(os.tmpdir(), 'spool e2e-'));
    let s = await open(data);
    try {
      s = (await body(s)) ?? s;
    } finally {
      await quit(s.app).catch(() => {});
      rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
  });
const read = async (page: Page, url: string) => {
  await page.getByLabel('Video or playlist link').fill(url);
  await page.keyboard.press('Enter');
};
const files = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []);

withApp('opens a link and saves the best video', async ({ page, out }) => {
  await read(page, link());
  await expect(page.getByRole('radio', { name: /2160p60/ })).toBeChecked();
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.locator('.job.done')).toContainText('3840×2160 at 60 fps, VP9, Opus');
  expect(files(out)).toEqual(['film [2160p60].mkv']);
});

withApp('saves audio and exact streams side by side', async ({ page, out }) => {
  await read(page, link());
  await page.getByRole('radio', { name: 'Audio only' }).check();
  await page.getByRole('radio', { name: /^MP3/ }).check();
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await page.getByRole('radio', { name: 'All streams' }).check();
  await page.getByRole('checkbox', { name: /avc-360/ }).check();
  await page.getByRole('checkbox', { name: /, aac/ }).check();
  await page.getByRole('button', { name: /Download$|Added/ }).click();
  await expect(page.locator('.job.done')).toHaveCount(2);
  expect(files(out).sort()).toEqual(['film [360p].mp4', 'film.mp3']);
});

withApp('pauses, survives a restart, and resumes', async (s) => {
  await read(s.page, link('slow/'));
  await s.page.getByRole('radio', { name: 'All streams' }).check();
  await s.page.getByRole('checkbox', { name: /avc-1080/ }).check();
  await s.page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(s.page.locator('.job.downloading')).toBeVisible();
  await s.page.getByRole('button', { name: 'Pause' }).click();
  await expect(s.page.locator('.job.paused')).toBeVisible();
  const again = await s.restart();
  await expect(again.page.locator('.job.paused')).toBeVisible();
  await again.page.getByRole('button', { name: 'Resume' }).click();
  await expect(again.page.locator('.job.done')).toBeVisible();
  expect(files(again.out)).toEqual(['film [1080p].mp4']);
  return again;
});

withApp('cancelling removes every trace', async ({ page, out }) => {
  await read(page, link('slow/'));
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.locator('.job.downloading')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel download' }).click();
  await expect(page.locator('.job')).toHaveCount(0);
  await expect.poll(() => files(out)).toEqual([]);
});

withApp('explains bad links and failed downloads', async ({ page }) => {
  await read(page, 'just some words');
  await expect(page.getByRole('alert')).toContainText('doesn’t look like a link');
  await read(page, `http://127.0.0.1:${PORT}/nothing.mp4`);
  await expect(page.getByRole('alert')).toContainText('unavailable');
  await read(page, link('broken/'));
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.locator('.job.failed')).toContainText('refused the download');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

withApp('keeps settings, rejects a bad proxy, and locks the window down', async (s) => {
  await s.page.getByRole('button', { name: 'Settings' }).click();
  await s.page.getByLabel('Proxy').fill('not a proxy');
  await s.page.getByLabel('Proxy').press('Tab');
  await expect(s.page.locator('#proxy-error')).toContainText('full proxy address');
  await s.page.getByRole('checkbox', { name: 'Cover image' }).uncheck();
  await s.page.getByLabel('Theme').selectOption('dark');
  const again = await s.restart();
  expect(await again.page.evaluate(() => window.spool.getSettings())).toMatchObject({ cover: false, theme: 'dark', proxy: '' });
  expect(await again.page.evaluate(() => typeof (globalThis as Record<string, unknown>).require)).toBe('undefined');
  await again.page.evaluate(() => { location.href = 'https://example.com/'; });
  await again.page.waitForTimeout(300);
  expect(again.page.url()).toMatch(/^app:\/\/spool\//);
  expect(await again.page.evaluate(() => fetch('../main.cjs').then((r) => r.status))).toBe(404);
  return again;
});
