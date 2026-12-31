import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import { chromeWindow } from './helpers';

test('external links use a themed confirmation that defaults to Cancel', async () => {
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<a href="mailto:someone@example.com">Mail</a>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('No local server');
  const origin = 'http://127.0.0.1:' + address.port;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + test.info().outputPath('profile')],
    env,
  });
  try {
    const chrome = await chromeWindow(app);
    const tab = app.windows().find((p) => p.url() === 'drift://newtab/')!;
    await tab.goto(origin);
    for (const theme of ['dark', 'light'] as const) {
      await chrome.evaluate(
        async (theme) =>
          window.drift.settings({
            ...(await window.drift.getState()).settings,
            theme,
          }),
        theme,
      );
      const link = tab.getByRole('link');
      if (theme === 'light')
        await link.evaluate((a) =>
          a.setAttribute(
            'href',
            'mailto:someone@example.com?body=' + 'x'.repeat(400),
          ),
        );
      await link.click();
      const modal = () =>
        app.windows().find((p) => p.url().startsWith('data:text/html'));
      await expect.poll(() => !!modal()).toBe(true);
      const prompt = modal()!;
      await expect(prompt.locator('#site')).toHaveText(origin);
      await expect(prompt.locator('#target')).toContainText(
        'mailto:someone@example.com',
      );
      await expect(
        prompt.getByRole('button', { name: 'Cancel' }),
      ).toBeFocused();
      await expect
        .poll(() =>
          prompt.evaluate(() => document.body.offsetHeight <= innerHeight),
        )
        .toBe(true);
      await prompt.screenshot({
        path: test.info().outputPath(theme + '.png'),
        omitBackground: true,
      });
      if (theme === 'dark') await prompt.keyboard.down('Escape');
      else await prompt.getByRole('button', { name: 'Cancel' }).click();
      await expect.poll(() => !!modal()).toBe(false);
    }
    await tab.getByRole('link').click();
    const modal = () =>
      app.windows().find((p) => p.url().startsWith('data:text/html'));
    await expect.poll(() => !!modal()).toBe(true);
    await tab.goto(origin + '/next');
    await expect.poll(() => !!modal()).toBe(false);
  } finally {
    await app.close();
    server.close();
  }
});
