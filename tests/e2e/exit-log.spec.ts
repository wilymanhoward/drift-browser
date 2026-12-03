import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromeWindow } from './helpers';

test('records why Drift quit and when a page process crashed', async () => {
  const server = createServer((_req, res) => res.end('<title>Page</title>'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const profile = test.info().outputPath('profile');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${profile}`],
    env,
  });
  const chrome = await chromeWindow(app);
  await chrome.evaluate((url) => window.drift.navigate(url), origin);
  await app.evaluate(({ webContents }, url) => {
    const page = webContents
      .getAllWebContents()
      .find((p) => p.getURL() === url);
    page!.forcefullyCrashRenderer();
  }, origin);
  await expect
    .poll(async () => {
      try {
        return await readFile(path.join(profile, 'drift.log'), 'utf8');
      } catch {
        return '';
      }
    })
    .toMatch(/page process gone/);
  await chrome.evaluate(() => window.drift.action('close')).catch(() => {});
  await app.waitForEvent('close');
  const log = await readFile(path.join(profile, 'drift.log'), 'utf8');
  expect(log).toMatch(/started /);
  expect(log).toMatch(/page process gone: (crashed|killed)/);
  expect(log).toMatch(/window closed from Drift/);
  expect(log).toMatch(/every window closed/);
  expect(log).toMatch(/quit with exit code 0/);
  server.close();
});
