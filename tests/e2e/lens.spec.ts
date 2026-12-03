import { test, expect, _electron as electron } from '@playwright/test';
import { chromeWindow } from './helpers';

test('a pasted image becomes a chip and Enter runs a Google Lens search in a new tab', async () => {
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
    const uploads: { method: string; url: string; body: Buffer | null }[] = [];
    // Stub Lens so the test never reaches Google.
    await app.context().route('https://lens.google.com/**', (route) => {
      const request = route.request();
      uploads.push({
        method: request.method(),
        url: request.url(),
        body: request.postDataBuffer(),
      });
      return route.fulfill({
        contentType: 'text/html',
        body: '<html><head><title>Lens fixture</title></head><body>Lens</body></html>',
      });
    });
    const tabCount = async () =>
      (await chrome.evaluate(() => window.drift.getState())).tabs.length;
    const before = await tabCount();
    const bar = chrome.getByRole('combobox', { name: 'Web address' });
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
    const expectUpload = (text: string) => {
      expect(uploads).toHaveLength(1);
      const [upload] = uploads.splice(0);
      expect(upload.method).toBe('POST');
      const url = new URL(upload.url);
      expect(url.pathname).toBe('/v3/upload');
      expect(url.searchParams.get('q')).toBe(text);
      const body = upload.body!.toString('latin1');
      expect(body).toContain('name="encoded_image"');
      expect(body).toContain('Content-Type: image/png');
      expect(upload.body!.includes(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(
        true,
      );
    };

    // The new-tab page's own search box takes a pasted image too, and
    // searches in the same tab.
    await expect
      .poll(() => app.windows().some((p) => p.url() === 'drift://newtab/'))
      .toBe(true);
    const newTab = app.windows().find((p) => p.url() === 'drift://newtab/')!;
    const field = newTab.locator('#query');
    await copyImage();
    await field.click();
    await field.press('Control+v');
    await expect(
      newTab.getByRole('img', { name: 'Pasted image' }),
    ).toBeVisible();
    await newTab.screenshot({
      path: test.info().outputPath('newtab-image.png'),
    });
    expect(uploads).toHaveLength(0);
    await newTab.getByRole('button', { name: 'Remove image' }).click();
    await expect(newTab.getByRole('img', { name: 'Pasted image' })).toHaveCount(
      0,
    );
    await field.press('Control+v');
    await field.fill('blue');
    await field.press('Enter');
    await expect(chrome.getByRole('tab', { selected: true })).toHaveText(
      'Lens fixture',
    );
    expect(await tabCount()).toBe(before);
    expectUpload('blue');

    // Text still pastes as text.
    await app.evaluate(({ clipboard }) => clipboard.writeText('plain words'));
    await chrome.evaluate(() => window.drift.action('open-command'));
    await bar.press('Control+v');
    await expect(bar).toHaveValue('plain words');
    await expect(chrome.getByRole('img', { name: 'Pasted image' })).toHaveCount(
      0,
    );
    await bar.fill('');

    await copyImage();
    await bar.press('Control+v');
    await expect(
      chrome.getByRole('img', { name: 'Pasted image' }),
    ).toBeVisible();
    await expect(bar).toHaveValue('');
    await chrome.screenshot({ path: test.info().outputPath('bar-image.png') });
    // Nothing goes to Google on paste.
    expect(uploads).toHaveLength(0);
    await chrome.getByRole('button', { name: 'Remove image' }).click();
    await expect(chrome.getByRole('img', { name: 'Pasted image' })).toHaveCount(
      0,
    );

    await bar.press('Control+v');
    await expect(
      chrome.getByRole('img', { name: 'Pasted image' }),
    ).toBeVisible();
    await bar.fill('red shoes');
    await bar.press('Enter');
    await expect(chrome.getByRole('tab', { selected: true })).toHaveText(
      'Lens fixture',
    );
    expect(await tabCount()).toBe(before + 1);
    expectUpload('red shoes');
    // The bar comes back empty, with no chip left over.
    await chrome.evaluate(() => window.drift.action('open-command'));
    await expect(chrome.getByRole('img', { name: 'Pasted image' })).toHaveCount(
      0,
    );
    // The main process rejects anything that is not an image.
    const rejected = await chrome.evaluate(() =>
      window.drift.lens(new TextEncoder().encode('<svg></svg>'), '').then(
        () => false,
        () => true,
      ),
    );
    expect(rejected).toBe(true);
  } finally {
    await app.close().catch(() => {});
  }
});
