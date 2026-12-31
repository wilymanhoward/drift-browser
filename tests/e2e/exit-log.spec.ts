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
  await expect
    .poll(() =>
      app.evaluate(
        ({ webContents }, url) =>
          webContents.getAllWebContents().some((p) => p.getURL() === url),
        origin,
      ),
    )
    .toBe(true);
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

test('a shell crash restores the interface without reloading the active page', async () => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${test.info().outputPath('profile')}`],
    env,
  });
  try {
    const chrome = await chromeWindow(app);
    await chrome.evaluate(() => window.drift.action('new-tab'));
    await expect
      .poll(() =>
        chrome.evaluate(async () => (await window.drift.getState()).loading),
      )
      .toBe(false);
    const before = await chrome.evaluate(() => window.drift.getState());
    await chrome.evaluate(() => window.drift.action('show-menu'));
    await expect(chrome.getByRole('menu')).toBeVisible();
    const pageIds = await app.evaluate(
      async ({ BrowserWindow, webContents }) => {
        const shell = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().includes('/renderer/index.html'),
        )!.webContents;
        const pages = webContents
          .getAllWebContents()
          .filter((p) => p.getURL().startsWith('drift://newtab'));
        for (const page of pages)
          await page.executeJavaScript('window.testMarker = true');
        await new Promise<void>((resolve) => {
          shell.once('render-process-gone', () => resolve());
          shell.forcefullyCrashRenderer();
        });
        return pages.map((p) => p.id);
      },
    );
    expect(pageIds.length).toBeGreaterThan(0);
    await expect
      .poll(
        () =>
          app.evaluate(async ({ BrowserWindow }) => {
            const shell = BrowserWindow.getAllWindows().find((w) =>
              w.webContents.getURL().includes('/renderer/index.html'),
            )?.webContents;
            if (!shell || shell.isCrashed() || shell.isLoading()) return null;
            return shell
              .executeJavaScript(
                "document.querySelector('aside') && window.drift.getState().then(s => !s.overlay && s.activeTabId)",
              )
              .catch(() => null);
          }),
        { timeout: 10000 },
      )
      .toBe(before.activeTabId);
    expect(
      await app.evaluate(
        async ({ webContents }, ids) =>
          Promise.all(
            ids.map((id) =>
              webContents.fromId(id)?.executeJavaScript('window.testMarker'),
            ),
          ),
        pageIds,
      ),
    ).toEqual(pageIds.map(() => true));
  } finally {
    await app.close();
  }
});
