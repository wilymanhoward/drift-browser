import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromeWindow } from './helpers';

test('Pilot stays dormant until enabled and only returns approved page text', async () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + test.info().outputPath('profile')],
    env: env as Record<string, string>,
  });
  const site = createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(
      '<body style="height:5000px">Visible story<form>SECRET</form><textarea>SECRET</textarea><div hidden>SECRET</div><div contenteditable>SECRET</div></body>',
    );
  });
  try {
    site.listen(0, '127.0.0.1');
    await once(site, 'listening');
    const addr = site.address();
    if (!addr || typeof addr === 'string') throw new Error('No test page');
    const url = 'http://127.0.0.1:' + addr.port + '/?SECRET';
    const chrome = await chromeWindow(app);
    const status = () => chrome.evaluate(() => window.drift.pilot('status'));
    expect((await status()).running).toBe(false);
    await expect(
      chrome.evaluate(() => window.drift.pilot('start')),
    ).rejects.toThrow();
    // Keep both the system clipboard and the user's real profile untouched.
    await app.evaluate(({ clipboard, dialog }) => {
      let text = '';
      clipboard.writeText = async (value) => {
        text = value;
      };
      clipboard.readText = async () => text;
      clipboard.clear = () => {
        text = '';
      };
      dialog.showMessageBox = async () => ({
        response: 0,
        checkboxChecked: false,
      });
    });
    await chrome.evaluate((url) => window.drift.navigate(url), url);
    const id = await chrome.evaluate(
      async () => (await window.drift.getState()).activeTabId,
    );
    await chrome.evaluate(() => window.drift.action('show-settings'));
    await chrome
      .getByRole('navigation', { name: 'Settings categories' })
      .getByRole('button', { name: 'Drift Pilot' })
      .click();
    await chrome.getByRole('button', { name: 'Start session' }).click();
    await chrome
      .getByRole('button', { name: 'Copy config' })
      .click({ timeout: 5000 });
    await expect(chrome.getByText(/Configuration copied/)).toBeVisible();
    const config = await app.evaluate(
      async ({ clipboard }) =>
        JSON.parse(await clipboard.readText()).mcpServers['drift-pilot'],
    );
    const rpc = async (name: string, args = {}) => {
      const response = await fetch(config.url, {
        method: 'POST',
        headers: {
          ...config.headers,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      expect(response.status).toBe(200);
      return (await response.json()).result;
    };
    await chrome.evaluate((id) => window.drift.tab({ type: 'select', id }), id);
    await expect
      .poll(async () =>
        chrome.evaluate(async () => (await window.drift.getState()).url),
      )
      .toBe(url);
    const denied = await rpc('read_page');
    expect(denied.isError).toBe(true);
    expect(JSON.stringify(denied)).not.toContain('Visible story');
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({
        response: 1,
        checkboxChecked: false,
      });
    });
    const result = await rpc('read_page');
    expect(result.content[0].text).toContain('Visible story');
    expect(result.content[0].text).not.toContain('SECRET');
    expect(
      (await rpc('scroll_page', { direction: 'down' })).content[0].text,
    ).toBe('Scrolled.');
    await app.evaluate(({ webContents }, url) => {
      const page = webContents
        .getAllWebContents()
        .find((p) => p.getURL() === url)!;
      page.focus();
      page.sendInputEvent({
        type: 'keyDown',
        keyCode: 'Escape',
        modifiers: ['control', 'alt'],
      });
      page.sendInputEvent({
        type: 'keyUp',
        keyCode: 'Escape',
        modifiers: ['control', 'alt'],
      });
    }, url);
    await expect.poll(async () => (await status()).running).toBe(false);
    await expect(fetch(config.url)).rejects.toThrow();
    expect(
      await app.evaluate(
        async ({ clipboard }) => (await clipboard.readText()).length,
      ),
    ).toBe(0);
    await chrome.evaluate(() => window.drift.action('private-window'));
    const privateShell = () =>
      app
        .windows()
        .find((p) => p !== chrome && p.url().includes('/renderer/index.html'));
    await expect.poll(() => !!privateShell()).toBe(true);
    const other = privateShell()!;
    await other.getByRole('complementary').waitFor();
    await other.evaluate(() => window.drift.action('show-settings'));
    await expect(
      other.evaluate(() => window.drift.pilot('start')),
    ).rejects.toThrow();
    expect(
      (await other.evaluate(() => window.drift.pilot('status'))).running,
    ).toBe(false);
  } finally {
    site.close();
    site.closeAllConnections();
    await app.close();
  }
});
