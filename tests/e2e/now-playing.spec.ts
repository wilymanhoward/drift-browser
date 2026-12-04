import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromeWindow } from './helpers';

// A page with a looping tone, built as a WAV file in the page.
const PAGE = `<title>Music</title><audio id="song" loop></audio><video id="preview" muted loop></video><script>
const rate = 8000, seconds = 2, n = rate * seconds;
const wav = new DataView(new ArrayBuffer(44 + n * 2));
const put = (at, text) => [...text].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)));
put(0, 'RIFF'); wav.setUint32(4, 36 + n * 2, true); put(8, 'WAVEfmt ');
wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
wav.setUint32(24, rate, true); wav.setUint32(28, rate * 2, true);
wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); put(36, 'data');
wav.setUint32(40, n * 2, true);
for (let i = 0; i < n; i++) wav.setInt16(44 + i * 2, Math.sin(i / rate * 440 * 2 * Math.PI) * 8000, true);
const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
document.getElementById('song').src = url;
document.getElementById('preview').src = url;
</script>`;

test('the sidebar shows what is playing and can pause and play it', async () => {
  // Chromium reports sound with a delay that grows when the machine is busy.
  test.setTimeout(60000);
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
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
    await chrome.evaluate((url) => window.drift.navigate(url), site);
    const run = (code: string) =>
      app.evaluate(
        ({ webContents }, { site, code }) =>
          webContents
            .getAllWebContents()
            .find((p) => p.getURL() === site)!
            .executeJavaScript(code, true),
        { site, code },
      );
    await expect
      .poll(() => run('document.title'), { timeout: 15000 })
      .toBe('Music');
    await chrome.evaluate(async () => {
      const current = await window.drift.getState();
      await window.drift.settings({
        ...current.settings,
        lockCollapsed: false,
      });
      await window.drift.sidebar({ pinned: true, expanded: true });
    });
    const card = chrome.getByRole('group', { name: 'Now playing' });

    // Silent video doesn't count.
    await run(`document.getElementById('preview').play()`);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await expect(card).toHaveCount(0);

    await run(`document.getElementById('song').play()`);
    await expect(card.getByRole('button', { name: 'Pause Music' })).toBeVisible(
      { timeout: 10000 },
    );
    // A new tab in front; the card still reaches the music.
    await chrome.evaluate(() => window.drift.action('new-tab'));
    await chrome.keyboard.press('Escape');
    await card.getByRole('button', { name: 'Pause Music' }).click();
    await expect
      .poll(() => run(`document.getElementById('song').paused`))
      .toBe(true);
    await card.getByRole('button', { name: 'Play Music' }).click();
    await expect
      .poll(() => run(`document.getElementById('song').paused`))
      .toBe(false);
    await card.getByTitle('Go to Music').click();
    await expect
      .poll(
        async () => (await chrome.evaluate(() => window.drift.getState())).url,
      )
      .toBe(site);
  } finally {
    await app.close().catch(() => {});
    server.close();
  }
});
