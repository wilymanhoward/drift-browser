import { test, expect, _electron as electron } from '@playwright/test';
import { chromeWindow } from './helpers';

// A stand-in for claude.ai: fills its box from ?q=, takes a real pasted
// image as an attachment (a thumbnail, with Send off while it "uploads"),
// and sends only on a real Enter press once nothing is uploading.
const CLAUDE = `<html><head><title>Claude fixture</title></head><body>
<div contenteditable="true" id="box"></div>
<button aria-label="Send message" id="send">Send</button><script>
const box = document.getElementById('box');
const send = document.getElementById('send');
let images = 0;
setTimeout(() => {
  box.textContent = new URL(location.href).searchParams.get('q') || '';
}, 300);
box.addEventListener('paste', (event) => {
  const file = [...event.clipboardData.files].find((f) => f.type.startsWith('image/'));
  if (!file || !event.isTrusted) return;
  event.preventDefault();
  const img = document.createElement('img');
  img.src = URL.createObjectURL(file);
  document.body.append(img);
  send.disabled = true;
  setTimeout(() => { images++; send.disabled = false; }, 800);
});
box.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || !event.isTrusted || send.disabled) return;
  document.title = 'Sent: ' + box.innerText.trim() + ' + ' + images + ' image';
});
</script></body></html>`;

test('/claude with a pasted image opens claude.ai, attaches it and sends', async () => {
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
    let lensCalls = 0;
    await app.context().route('https://lens.google.com/**', (route) => {
      lensCalls++;
      return route.abort();
    });
    const copyImage = () =>
      app.evaluate(({ clipboard, ClipboardItem, nativeImage }) => {
        const png = nativeImage
          .createFromBitmap(Buffer.alloc(16 * 16 * 4, 200), {
            width: 16,
            height: 16,
          })
          .toPNG();
        const blob = new Blob([new Uint8Array(png)], { type: 'image/png' });
        return clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      });
    const title = () =>
      chrome.getByRole('tab', { selected: true }).textContent();

    // The new tab page's box: image, then "/claude <question>" in orange.
    await expect
      .poll(() => app.windows().some((p) => p.url() === 'drift://newtab/'))
      .toBe(true);
    const newTab = app.windows().find((p) => p.url() === 'drift://newtab/')!;
    const field = newTab.locator('#query');
    await copyImage();
    await field.focus();
    await field.press('Control+v');
    await expect(
      newTab.getByRole('img', { name: 'Pasted image' }),
    ).toBeVisible();
    await field.pressSequentially('/claude where is this place?');
    await expect(newTab.locator('.query-mirror mark')).toHaveText('/claude');
    // The page posts to Drift and stays put; Drift moves the tab.
    await field.press('Enter', { noWaitAfter: true });
    await expect
      .poll(title, { timeout: 15000 })
      .toBe('Sent: where is this place? + 1 image');

    // The command bar does the same.
    await chrome.evaluate(() => window.drift.action('open-command'));
    const bar = chrome.getByRole('combobox', { name: 'Web address' });
    await copyImage();
    await bar.press('Control+v');
    await expect(
      chrome.getByRole('img', { name: 'Pasted image' }),
    ).toBeVisible();
    await bar.fill('/claude what colour is it');
    await expect(
      chrome.getByText('Enter to ask Claude about this image.'),
    ).toBeVisible();
    await bar.press('Enter');
    await expect
      .poll(title, { timeout: 15000 })
      .toBe('Sent: what colour is it + 1 image');
    expect(lensCalls).toBe(0);

    // A post to Drift without the new tab page's secret is refused, so no
    // other page can make Drift send to Claude.
    await chrome.evaluate(() => window.drift.action('new-tab'));
    await chrome.evaluate(() => window.drift.action('open-command'));
    await chrome.keyboard.press('Escape');
    await expect
      .poll(() => app.windows().some((p) => p.url() === 'drift://newtab/'))
      .toBe(true);
    const fresh = app.windows().find((p) => p.url() === 'drift://newtab/')!;
    await fresh.evaluate(() => {
      const form = document.createElement('form');
      form.method = 'post';
      form.enctype = 'multipart/form-data';
      form.action = 'drift://newtab/claude';
      for (const [name, value] of [
        ['q', '/claude forged'],
        ['token', 'wrong'],
      ]) {
        const input = document.createElement('input');
        input.name = name;
        input.value = value;
        form.append(input);
      }
      document.body.append(form);
      form.submit();
    });
    await expect
      .poll(() => fresh.evaluate(() => document.body.innerText).catch(() => ''))
      .toBe('Forbidden');
  } finally {
    await app.close().catch(() => {});
  }
});
