import { test, expect, _electron as electron } from '@playwright/test';
import { chromeWindow } from './helpers';

test('/claude in the command bar opens claude.ai with the prompt', async () => {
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
    await chrome.evaluate(() => window.drift.action('open-command'));
    const bar = chrome.getByRole('combobox', { name: 'Web address' });
    await bar.fill('/claude hello world');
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
