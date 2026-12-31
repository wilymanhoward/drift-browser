import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
} from '@playwright/test';
import { chromeWindow } from './helpers';
const launch = (replay = false) => {
  const env = { ...process.env, DRIFT_WELCOME: '1' } as NodeJS.ProcessEnv;
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
    args: [
      '.',
      '--user-data-dir=' + test.info().outputPath('profile'),
      ...(replay ? ['--show-welcome'] : []),
    ],
    env: env as Record<string, string>,
  });
};
test('explicit welcome replay preserves an existing name and lasts one launch', async () => {
  let app = await launch();
  try {
    await chromeWindow(app);
    let page = await home(app);
    await page.locator('#name').fill('Jo & "Kim"');
    await page.locator('#intro .begin').click();
    await page.locator('#guide .begin').click({ noWaitAfter: true });
    await expect(page.locator('#query')).toBeVisible();
    await app.close();
    app = await launch(true);
    await chromeWindow(app);
    page = await home(app);
    await expect(page.locator('#name')).toHaveValue('Jo & "Kim"');
    await page.locator('.skip').click();
    await page.locator('#guide .begin').click({ noWaitAfter: true });
    await expect(page.locator('.greeting')).toContainText('Jo & "Kim"');
    await app.close();
    app = await launch();
    await chromeWindow(app);
    await expect((await home(app)).locator('#query')).toBeVisible();
  } finally {
    await app.close();
  }
});
async function home(app: ElectronApplication) {
  await expect
    .poll(() => app.windows().some((p) => p.url() === 'drift://newtab/'))
    .toBe(true);
  return app.windows().find((p) => p.url() === 'drift://newtab/')!;
}
for (const skip of [false, true])
  test(
    skip
      ? 'Skip ignores typed name and allows a later profile edit'
      : 'First launch personalizes the greeting once',
    async () => {
      let app = await launch();
      try {
        let chrome = await chromeWindow(app);
        let page = await home(app);
        await expect(
          page.getByRole('heading', { name: 'Welcome to Drift' }),
        ).toBeVisible();
        await expect(page.locator('#guide')).toBeHidden();
        await expect(page.locator('h1')).toHaveCSS('font-family', /Newsreader/);
        await page.locator('#name').fill('Kim & Jo');
        await page
          .getByRole('button', { name: skip ? 'Skip' : 'Continue' })
          .click({ noWaitAfter: true });
        await expect(page.locator('#intro')).toBeHidden();
        await expect(page.locator('code')).toHaveText(['/claude', '/gpt']);
        await page.getByRole('button', { name: 'Back' }).click();
        await expect(page.locator('#name')).toHaveValue('Kim & Jo');
        await page
          .getByRole('button', { name: skip ? 'Skip' : 'Continue' })
          .click();
        await page
          .getByRole('button', { name: 'Get started' })
          .click({ noWaitAfter: true });
        await expect(page.locator('#query')).toBeVisible();
        expect(await chrome.evaluate(() => window.drift.getProfileName())).toBe(
          skip ? '' : 'Kim & Jo',
        );
        if (skip)
          await expect(page.locator('.greeting')).not.toContainText('Kim');
        else await expect(page.locator('.greeting')).toContainText('Kim & Jo');
        await app.close();
        app = await launch();
        chrome = await chromeWindow(app);
        page = await home(app);
        await expect(page.locator('#query')).toBeVisible();
        await expect(page.locator('.welcome')).toHaveCount(0);
        await chrome.evaluate(() => window.drift.action('show-settings'));
        await chrome
          .getByRole('button', { name: 'Profile', exact: true })
          .click();
        const name = chrome.getByLabel('Greeting name');
        await expect(name).toHaveValue(skip ? '' : 'Kim & Jo');
        await name.fill('River');
        await chrome.getByRole('button', { name: 'Save name' }).click();
        await expect
          .poll(() => chrome.evaluate(() => window.drift.getProfileName()))
          .toBe('River');
        await chrome.evaluate(() => window.drift.action('new-tab'));
        await expect
          .poll(
            () =>
              app.windows().filter((p) => p.url() === 'drift://newtab/').length,
          )
          .toBe(2);
        const fresh = app
          .windows()
          .find((p) => p !== page && p.url() === 'drift://newtab/')!;
        await expect(fresh.locator('.greeting')).toContainText('River');
        await chrome.evaluate(() => window.drift.action('show-settings'));
        await chrome
          .getByRole('button', { name: 'Profile', exact: true })
          .click();
        await chrome.getByRole('button', { name: 'Remove name' }).click();
        await expect
          .poll(() => chrome.evaluate(() => window.drift.getProfileName()))
          .toBe('');
      } finally {
        await app.close();
      }
    },
  );
