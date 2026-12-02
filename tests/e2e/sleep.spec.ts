import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromeWindow } from './helpers';

test('tabs stay loaded until memory is low, unless the timer is chosen', async () => {
  test.setTimeout(150_000);
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<title>Page ${req.url}</title>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
    const state = () => chrome.evaluate(() => window.drift.getState());
    for (const page of ['one', 'two'])
      await chrome.evaluate(async (url) => {
        await window.drift.action('new-tab');
        await window.drift.navigate(url);
      }, `${origin}/${page}`);
    await expect
      .poll(async () => (await state()).tabs.map((tab) => tab.title))
      .toContain('Page /one');
    const idle = (await state()).tabs.find((tab) => tab.title === 'Page /one')!;
    // The default: the timer and awake limit are set as low as they go, yet
    // with memory to spare the idle tab stays loaded.
    expect((await state()).settings.sleepOnlyWhenLowMemory).toBe(true);
    await chrome.evaluate(async () => {
      const s = await window.drift.getState();
      await window.drift.settings({
        ...s.settings,
        unloadMinutes: 1,
        maxAwakeTabs: 1,
      });
    });
    await app.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 61000;
    });
    // The sleep check runs every 30 seconds.
    await new Promise((resolve) => setTimeout(resolve, 33000));
    expect(
      (await state()).tabs.find((tab) => tab.id === idle.id)?.unloaded,
    ).toBe(false);

    await chrome.evaluate(async () => {
      const s = await window.drift.getState();
      await window.drift.settings({
        ...s.settings,
        sleepOnlyWhenLowMemory: false,
      });
    });
    await expect
      .poll(
        async () =>
          (await state()).tabs.find((tab) => tab.id === idle.id)?.unloaded,
        { timeout: 35000 },
      )
      .toBe(true);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
