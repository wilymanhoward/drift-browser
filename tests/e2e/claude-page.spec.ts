import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromeWindow } from './helpers';

// A stand-in for claude.ai: fills its box from ?q=, takes pasted text as an
// attachment (Send off while it "uploads"), and sends on a real Enter press.
const CLAUDE = `<html><head><title>Claude fixture</title></head><body>
<div contenteditable="true" id="box"></div>
<button aria-label="Send message" id="send">Send</button><script>
const box = document.getElementById('box');
const send = document.getElementById('send');
let pasted = '';
setTimeout(() => {
  box.textContent = new URL(location.href).searchParams.get('q') || '';
}, 300);
box.addEventListener('paste', (event) => {
  const text = event.clipboardData.getData('text/plain');
  if (!text || !event.isTrusted) return;
  event.preventDefault();
  send.disabled = true;
  setTimeout(() => { pasted = text; send.disabled = false; }, 800);
});
box.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || !event.isTrusted || send.disabled) return;
  document.title = 'Sent: ' + box.innerText.trim() + ' | ' + pasted.split('\\n').join(' / ');
});
</script></body></html>`;

test('/claude about this page opens claude.ai beside it and sends the page', async () => {
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Recipe</title><p>Bake at 180 degrees.</p>');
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
    await app
      .context()
      .route('https://claude.ai/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: CLAUDE }),
      );
    const state = () => chrome.evaluate(() => window.drift.getState());
    await chrome.evaluate((url) => window.drift.navigate(url), site);
    await expect.poll(async () => (await state()).title).toBe('Recipe');
    await app.evaluate(({ clipboard }) => clipboard.writeText('mine'));

    await chrome.evaluate(() => window.drift.action('open-command'));
    const bar = chrome.getByRole('combobox', { name: 'Web address' });
    await bar.fill('/claude how hot');
    await expect(
      chrome.getByRole('option', { name: /Ask Claude about this page/ }),
    ).toBeVisible();
    await bar.press('Shift+Enter');

    // A new tab asks; the page stays open in its own.
    await expect
      .poll(async () => (await state()).title, { timeout: 15000 })
      .toBe(`Sent: how hot | / / Recipe / ${site} / / Bake at 180 degrees.`);
    expect((await state()).tabs.map((tab) => tab.title)).toContain('Recipe');
    // The user's clipboard is put back.
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
      'mine',
    );

    // Not offered without a web page to send.
    await chrome.evaluate(() => window.drift.action('new-tab'));
    await chrome.evaluate(() => window.drift.action('open-command'));
    await bar.fill('/claude hi');
    await expect(
      chrome.getByRole('option', { name: /Ask Claude/ }),
    ).toHaveCount(1);
  } finally {
    await app.close().catch(() => {});
    server.close();
  }
});
