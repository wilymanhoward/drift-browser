import { test, expect, _electron as electron } from '@playwright/test';
import type { Page } from '@playwright/test';
import { chromeWindow } from './helpers';

// A video fed from a canvas, so the test needs no media file.
const VIDEO_PAGE = `<!doctype html><title>Video fixture</title>
<canvas width="64" height="36"></canvas><video muted autoplay></video>
<script>
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
setInterval(() => { ctx.fillStyle = '#' + Math.floor(Math.random() * 4095).toString(16).padStart(3, '0'); ctx.fillRect(0, 0, 64, 36); }, 50);
document.querySelector('video').srcObject = canvas.captureStream(20);
</script>`;

test('picture in picture and translate page', async () => {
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
    const translations: string[] = [];
    // Every site here is stubbed; nothing reaches the network.
    await app
      .context()
      .route('https://video.test/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: VIDEO_PAGE }),
      );
    await app.context().route('https://translate.google.com/**', (route) => {
      translations.push(route.request().url());
      return route.fulfill({
        contentType: 'text/html',
        body: '<title>Translated fixture</title>',
      });
    });
    await app
      .context()
      .route('https://*.translate.goog/**', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<title>Proxy</title>',
        }),
      );
    await app
      .context()
      .route('https://www.example.com/**', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<title>Original</title>',
        }),
      );
    const open = async (url: string) => {
      await chrome.evaluate((u) => window.drift.navigate(u), url);
      let page: Page | undefined;
      await expect
        .poll(() => (page = app.windows().find((p) => p.url() === url)))
        .toBeTruthy();
      return page!;
    };
    const action = (name: 'pip' | 'translate') =>
      chrome.evaluate((a) => window.drift.action(a), name);
    const activeURL = async () =>
      (await chrome.evaluate(() => window.drift.getState())).url;

    // Picture in picture: on, then off again from the same command.
    const video = await open('https://video.test/');
    await expect
      .poll(() =>
        video.evaluate(() => document.querySelector('video')!.videoWidth),
      )
      .toBeGreaterThan(0);
    await action('pip');
    await expect
      .poll(() => video.evaluate(() => !!document.pictureInPictureElement))
      .toBe(true);
    await action('pip');
    await expect
      .poll(() => video.evaluate(() => !!document.pictureInPictureElement))
      .toBe(false);

    // The menu offers both on web pages.
    await chrome.evaluate(() => window.drift.action('show-menu'));
    await expect(
      chrome.getByRole('menuitem', { name: 'Picture in picture' }),
    ).toBeEnabled();
    await expect(
      chrome.getByRole('menuitem', { name: 'Translate page' }),
    ).toBeEnabled();
    await chrome.keyboard.press('Escape');

    // Translate goes through Google's page proxy in the same tab.
    await action('translate');
    await expect.poll(() => translations.length).toBe(1);
    const sent = new URL(translations[0]);
    expect(sent.pathname).toBe('/translate');
    expect(sent.searchParams.get('u')).toBe('https://video.test/');
    expect(sent.searchParams.get('sl')).toBe('auto');
    expect(sent.searchParams.get('tl')).toMatch(/^[a-z]{2,3}(-[A-Z]{2})?$/);

    // On a translated page the same command goes back to the original.
    await open(
      'https://www-example-com.translate.goog/a?_x_tr_sl=auto&_x_tr_tl=th',
    );
    await chrome.evaluate(() => window.drift.action('show-menu'));
    await expect(
      chrome.getByRole('menuitem', { name: 'Show original page' }),
    ).toBeVisible();
    await chrome.keyboard.press('Escape');
    await action('translate');
    await expect.poll(activeURL).toBe('https://www.example.com/a');
  } finally {
    await app.close();
  }
});
