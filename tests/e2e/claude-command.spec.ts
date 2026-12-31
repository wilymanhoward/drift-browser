import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromeWindow } from './helpers';

// A stand-in for claude.ai: like the real site, it fills its box from ?q=
// without sending, and only an Enter press in the box sends.
const CLAUDE = `<html><head><title>Claude fixture</title></head><body>
<div contenteditable="true" id="box"></div><script>
const box = document.getElementById('box');
setTimeout(() => {
  box.textContent = new URL(location.href).searchParams.get('q') || '';
  if (box.textContent === 'hello world') {
    history.replaceState({}, '', '/new?model=default');
    const send = document.createElement('button');
    send.setAttribute('aria-label', 'Send message');
    send.disabled = true;
    send.onclick = () => document.title = 'Clicked: ' + box.innerText;
    document.body.append(send);
    setTimeout(() => send.disabled = false, 1300);
  }
}, 300);
box.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && event.isTrusted)
    document.title = 'Sent: ' + box.innerText.trim();
});
</script></body></html>`;

test('/claude turns orange, opens claude.ai and sends the typed prompt', async () => {
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(
      '<title>Other site</title><a id="link" href="https://claude.ai/new?q=from%20a%20link">Ask</a>',
    );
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
    const title = () =>
      chrome.getByRole('tab', { selected: true }).textContent();

    // The new tab page's own box: "/claude" turns orange, Enter asks Claude.
    await expect
      .poll(() => app.windows().some((p) => p.url() === 'drift://newtab/'))
      .toBe(true);
    const newTab = app.windows().find((p) => p.url() === 'drift://newtab/')!;
    const box = newTab.locator('#query');
    await box.pressSequentially('/claude from the new tab');
    await expect(newTab.locator('.query-mirror mark')).toHaveText('/claude');
    await box.press('Enter');
    await expect.poll(title).toBe('Sent: from the new tab');
    expect((await chrome.evaluate(() => window.drift.getState())).url).toBe(
      'https://claude.ai/new?q=from%20the%20new%20tab',
    );

    // The command bar does the same.
    await chrome.evaluate(() => window.drift.action('open-command'));
    const bar = chrome.getByRole('combobox', { name: 'Web address' });
    await bar.fill('/claude hello world');
    await expect(chrome.locator('.query-mirror mark')).toHaveText('/claude');
    await expect(
      chrome.getByText('Enter to ask Claude on claude.ai.'),
    ).toBeVisible();
    await expect(
      chrome.getByRole('option', { name: /^Ask Claude hello/ }),
    ).toBeVisible();
    await bar.press('Enter');
    await expect.poll(title).toBe('Clicked: hello world');

    // A claude.ai link from a web page, or typed as an address, only fills in.
    await chrome.evaluate((url) => window.drift.navigate(url), site);
    await expect.poll(title).toBe('Other site');
    await app.evaluate(({ webContents }, site) => {
      const page = webContents
        .getAllWebContents()
        .find((p) => p.getURL() === site)!;
      return page.executeJavaScript("document.getElementById('link').click()");
    }, site);
    await expect.poll(title).toBe('Claude fixture');
    await chrome.evaluate(() =>
      window.drift.navigate('https://claude.ai/new?q=typed%20link'),
    );
    await expect
      .poll(
        async () => (await chrome.evaluate(() => window.drift.getState())).url,
      )
      .toBe('https://claude.ai/new?q=typed%20link');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(await title()).toBe('Claude fixture');
  } finally {
    await app.close().catch(() => {});
    server.close();
  }
});
