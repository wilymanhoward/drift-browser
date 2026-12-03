import { test, expect, _electron as electron } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromeWindow } from './helpers';

// Runs a script in the first view whose address passes `match`.
const inView = (app: ElectronApplication, match: string, code: string) =>
  app.evaluate(
    ({ BrowserWindow }, { match, code }) => {
      const view = BrowserWindow.getAllWindows()
        .flatMap((win) => win.contentView.children)
        .map((child) => (child as Electron.WebContentsView).webContents)
        .find((page) => page && page.getURL().includes(match));
      return view ? view.executeJavaScript(code) : null;
    },
    { match, code },
  );
// The notice card Drift draws over the page.
const NOTICE = encodeURIComponent('id="text"');
const noticeText = (app: ElectronApplication) =>
  inView(app, NOTICE, `document.getElementById('text').textContent`);
// A real click, as the user makes it, on an element of the page at `match`.
const click = (app: ElectronApplication, match: string, selector: string) =>
  app.evaluate(
    async ({ BrowserWindow }, { match, selector }) => {
      const page = BrowserWindow.getAllWindows()
        .flatMap((win) => win.contentView.children)
        .map((child) => (child as Electron.WebContentsView).webContents)
        .find((page) => page && page.getURL().includes(match))!;
      const { x, y } = await page.executeJavaScript(
        `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`,
      );
      page.focus();
      page.sendInputEvent({
        type: 'mouseDown',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
      page.sendInputEvent({
        type: 'mouseUp',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
    },
    { match, selector },
  );

test('blocks pop-ups without a click, names the site, and flags full screen', async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/spam')
      return res.end(
        `<title>Spam</title><script>window.open('/target', '_blank')</script>`,
      );
    if (req.url === '/target') return res.end(`<title>Target</title>`);
    if (req.url === '/signin')
      return res.end(`<title>Sign in with Google</title>`);
    res.end(
      `<title>Home</title><button id="popup" onclick="window.open('/signin', 'w', 'width=400,height=500')">Sign in</button><button id="full" onclick="document.documentElement.requestFullscreen()">Full</button>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const host = new URL(origin).host;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${test.info().outputPath('profile')}`],
    env,
  });
  try {
    const chrome = await chromeWindow(app);
    const tabs = async () =>
      (await chrome.evaluate(() => window.drift.getState())).tabs.map(
        (tab) => tab.title,
      );

    // No click: the pop-up is blocked and the notice offers to open it.
    await chrome.evaluate(
      (url) => window.drift.navigate(url),
      `${origin}/spam`,
    );
    await expect.poll(() => noticeText(app)).toBe(`Pop-up blocked on ${host}`);
    expect(await tabs()).not.toContain('Target');
    await inView(app, NOTICE, `document.getElementById('action').click()`);
    await expect.poll(tabs).toContain('Target');

    // A click opens a pop-up window, titled with its site.
    await chrome.evaluate(
      (url) => window.drift.navigate(url),
      `${origin}/home`,
    );
    await expect
      .poll(() => inView(app, `${origin}/home`, 'document.title'))
      .toBe('Home');
    // No FedCM, which Electron can't show, so "Sign in with Google" buttons
    // fall back to Google's pop-up instead of doing nothing.
    expect(
      await inView(app, `${origin}/home`, `'IdentityCredential' in window`),
    ).toBe(false);
    await click(app, `${origin}/home`, '#popup');
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().map((win) => win.getTitle()),
        ),
      )
      .toContain(`${host} — Sign in with Google`);
    await app.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows())
        if (win.getParentWindow()) win.close();
    });

    // Full screen says which site took it and how to leave.
    await click(app, `${origin}/home`, '#full');
    await expect
      .poll(() => noticeText(app))
      .toBe(`${host} is now full screen. Press Esc to exit.`);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
