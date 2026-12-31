import { test, expect, _electron as electron } from '@playwright/test';
import { chromeWindow } from './helpers';

test('empty profiles enable the Store bridge on the first Store navigation', async () => {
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
    const preloads = () =>
      app.evaluate(
        ({ session }) =>
          session
            .fromPartition('persist:drift')
            .getPreloadScripts()
            .filter((script) => script.id === 'electron-chrome-web-store')
            .length,
      );
    expect(await preloads()).toBe(0);
    await app.context().route('https://chromewebstore.google.com/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<title>Store fixture</title><body>Store fixture</body>',
      }),
    );
    const url = 'https://chromewebstore.google.com/detail/fixture';
    await chrome.evaluate((url) => window.drift.navigate(url), url);
    await expect.poll(preloads).toBe(1);
    await expect
      .poll(() =>
        app.evaluate(
          ({ webContents }, url) =>
            webContents
              .getAllWebContents()
              .find((page) => page.getURL() === url)
              ?.executeJavaScript(
                'window.electronWebstore?.getFullChromeVersion().then(v => v.version_number)',
              ),
          url,
        ),
      )
      .toMatch(/^\d+\./);
    expect(await preloads()).toBe(1);
  } finally {
    await app.close();
  }
});
