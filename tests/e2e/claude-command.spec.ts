import { test, expect, _electron as electron } from '@playwright/test';
import { chromeWindow } from './helpers';

test('/claude turns orange and opens claude.ai from the new tab and the command bar', async () => {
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
    // Stub claude.ai so the test never reaches it.
    await app.context().route('https://claude.ai/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<html><head><title>Claude fixture</title></head><body>Claude</body></html>',
      }),
    );
    // The new tab page's own box: "/claude" turns orange, Enter asks Claude.
    const newTab = await expect
      .poll(() =>
        app.windows().find((page) => page.url() === 'drift://newtab/'),
      )
      .toBeTruthy()
      .then(() =>
        app.windows().find((page) => page.url() === 'drift://newtab/')!,
      );
    const box = newTab.locator('#query');
    await box.pressSequentially('/claude from the new tab');
    await expect(newTab.locator('.query-mirror mark')).toHaveText('/claude');
    await expect(newTab.locator('.query-mirror mark')).not.toHaveCSS(
      'color',
      await box.evaluate((el) => getComputedStyle(el).caretColor),
    );
    await newTab.screenshot({ path: test.info().outputPath('newtab.png') });
    await box.press('Enter');
    await expect
      .poll(
        async () => (await chrome.evaluate(() => window.drift.getState())).url,
      )
      .toBe('https://claude.ai/new?q=from%20the%20new%20tab');

    await chrome.evaluate(() => window.drift.action('open-command'));
    const bar = chrome.getByRole('combobox', { name: 'Web address' });
    await bar.fill('/claude hello world');
    await expect(chrome.locator('.query-mirror mark')).toHaveText('/claude');
    await chrome.screenshot({ path: test.info().outputPath('command.png') });
    await expect(
      chrome.getByText('Enter to ask Claude on claude.ai.'),
    ).toBeVisible();
    await expect(
      chrome.getByRole('option', { name: /Ask Claude/ }),
    ).toBeVisible();
    await bar.press('Enter');
    await expect(chrome.getByRole('tab', { selected: true })).toHaveText(
      'Claude fixture',
    );
    await expect
      .poll(
        async () => (await chrome.evaluate(() => window.drift.getState())).url,
      )
      .toBe('https://claude.ai/new?q=hello%20world');
  } finally {
    await app.close().catch(() => {});
  }
});
