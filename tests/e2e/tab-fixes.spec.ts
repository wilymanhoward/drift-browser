import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromeWindow } from './helpers';

test('self-closing pages, closed Essentials and re-selected workspaces behave', async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/closer')
      return res.end(
        `<title>Signed in</title><script>setTimeout(() => window.close(), 300)</script>`,
      );
    res.end(`<title>Home</title><a href="/closer" target="_blank">Sign in</a>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (item): item is [string, string] => item[1] !== undefined,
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
    await chrome.evaluate((url) => window.drift.navigate(url), `${origin}/`);
    await expect.poll(async () => (await state()).title).toBe('Home');

    // A sign-in tab that closes itself leaves no dead tab behind.
    await app
      .windows()
      .find((page) => page.url() === `${origin}/`)!
      .getByRole('link', { name: 'Sign in' })
      .click();
    await expect
      .poll(async () => (await state()).tabs.map((tab) => tab.title))
      .toContain('Signed in');
    await expect
      .poll(async () => (await state()).tabs.map((tab) => tab.title), {
        timeout: 10000,
      })
      .toEqual(['Home']);

    // Re-selecting the current workspace keeps the current tab.
    await chrome.evaluate(() => window.drift.action('new-tab'));
    await chrome.keyboard.press('Escape');
    const second = (await state()).activeTabId;
    await chrome.evaluate(async () => {
      const current = await window.drift.getState();
      await window.drift.workspace({
        type: 'select',
        id: current.activeWorkspaceId,
      });
    });
    expect((await state()).activeTabId).toBe(second);

    // A closed Essential stays closed, here and in a new window.
    const home = (await state()).tabs.find((tab) => tab.title === 'Home')!;
    await chrome.evaluate(
      (id) => window.drift.tab({ type: 'pin', id }),
      home.id,
    );
    await expect
      .poll(async () => (await state()).tabs.filter((t) => t.pinned).length)
      .toBe(1);
    await chrome.evaluate(
      (id) => window.drift.tab({ type: 'close', id }),
      home.id,
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await state()).tabs.filter((t) => t.pinned)).toHaveLength(0);
    await chrome.evaluate(() => window.drift.action('new-window'));
    await expect
      .poll(() =>
        app.evaluate(
          ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
        ),
      )
      .toBe(2);
    const pinnedElsewhere = await app.evaluate(async ({ BrowserWindow }) => {
      const chromes = BrowserWindow.getAllWindows().map((w) => w.webContents);
      const states = await Promise.all(
        chromes.map((c) =>
          c.executeJavaScript('window.drift.getState()').catch(() => null),
        ),
      );
      return states
        .filter(Boolean)
        .flatMap((s) => s.tabs)
        .filter((t: { pinned: boolean }) => t.pinned).length;
    });
    expect(pinnedElsewhere).toBe(0);
  } finally {
    await app.close().catch(() => {});
    server.close();
  }
});
