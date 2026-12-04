import { _electron as electron, expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromeWindow } from './helpers';

const launch = () => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
    args: ['.', `--user-data-dir=${test.info().outputPath('profile')}`],
    env,
  });
};

test('third-party cookies are kept per site, so trackers cannot follow you', async () => {
  // One "tracker" (localhost) embedded in two unrelated sites (127.0.0.1 and site.localhost)
  // Each frame request records which cookies it carried.
  const sent: Record<string, string[]> = {};
  let visit = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    res.setHeader('Content-Type', 'text/html');
    if (url.pathname === '/frame') {
      (sent[url.searchParams.get('from')!] ??= []).push(
        req.headers.cookie ?? '',
      );
      res.setHeader(
        'Set-Cookie',
        `t=${++visit}; SameSite=None; Secure; Path=/`,
      );
      res.end('frame');
    } else if (url.pathname === '/first') {
      (sent.first ??= []).push(req.headers.cookie ?? '');
      res.setHeader('Set-Cookie', 'f=1; SameSite=None; Secure; Path=/');
      res.end('<title>Tracker</title>first party');
    } else {
      const port = (server.address() as AddressInfo).port;
      res.end(
        `<title>Site</title><iframe src="http://localhost:${port}/frame?from=${url.searchParams.get('from')}"></iframe>`,
      );
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const port = (server.address() as AddressInfo).port;
  const app = await launch();
  try {
    const chrome = await chromeWindow(app);
    const open = async (url: string, from: string, count: number) => {
      await chrome.evaluate((target) => window.drift.navigate(target), url);
      await expect.poll(() => sent[from]?.length ?? 0).toBe(count);
    };
    // Visiting the tracker directly sets a first-party cookie.
    await open(`http://localhost:${port}/first`, 'first', 1);
    await open(`http://127.0.0.1:${port}/page?from=a`, 'a', 1);
    await open(`http://127.0.0.1:${port}/page?from=a`, 'a', 2);
    await open(`http://site.localhost:${port}/page?from=b`, 'b', 1);
    await open(`http://localhost:${port}/first`, 'first', 2);
    // Embedded, the tracker never sees its first-party cookie.
    expect(sent.a[0]).toBe('');
    // On the same site, the embed keeps its own cookie (embeds keep working)…
    expect(sent.a[1]).toBe('t=1');
    // …but on another site it starts empty, so it cannot link the two visits.
    expect(sent.b[0]).toBe('');
    // And its embedded cookie never reaches it as a first party.
    expect(sent.first[1]).toBe('f=1');
  } finally {
    await app.close();
    server.close();
  }
});

test('a cross-site frame reads and writes only its own partitioned cookies', async () => {
  // The "tracker" (localhost) sets cookies from JavaScript, embedded in two
  // sites (127.0.0.1 and site.localhost), and reports what it could see.
  const reports: Record<string, Record<string, unknown>[]> = {};
  const workerCookies: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    const port = (server.address() as AddressInfo).port;
    const from = url.searchParams.get('from')!;
    if (url.pathname === '/sw.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(
        `fetch('http://localhost:${port}/worker', { credentials: 'include' });`,
      );
      return;
    }
    if (url.pathname === '/worker') {
      workerCookies.push(req.headers.cookie ?? '');
      res.end();
      return;
    }
    if (url.pathname === '/report') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        (reports[from] ??= []).push({
          ...JSON.parse(body),
          sent: req.headers.cookie ?? '',
        });
        res.end();
      });
      return;
    }
    res.setHeader('Content-Type', 'text/html');
    if (url.pathname === '/first') {
      res.setHeader('Set-Cookie', 'f=1; SameSite=None; Secure; Path=/');
      res.end('<title>Tracker</title>first party');
    } else if (url.pathname === '/frame') {
      // Same-origin about:blank frames get no preload of their own, so it
      // also tries reading through those, however they were made.
      res.end(`<body><iframe></iframe><script>
        const parsed = frames[0].document.cookie;
        const before = document.cookie;
        document.cookie = 'j=' + Math.random().toString(36).slice(2) + '; SameSite=None; Secure; Path=/';
        const blank = document.body.appendChild(document.createElement('iframe'));
        document.body.insertAdjacentHTML('beforeend', '<iframe></iframe>');
        const report = {
          before,
          after: document.cookie,
          blank: [
            frames[0].document.cookie,
            parsed,
            blank.contentDocument.cookie,
            frames[2].document.cookie,
          ].join(),
          cookieStore: 'cookieStore' in window,
          sharedWorker: typeof SharedWorker,
        };
        navigator.serviceWorker.register('/sw.js').then(() => 'registered', (error) => error.name)
          .then((worker) => fetch('/report?from=${from}', { method: 'POST', body: JSON.stringify({ ...report, worker }) }));
      </script>`);
    } else if (url.pathname === '/worker-page') {
      // A first-party service worker that calls the tracker.
      res.end(
        `<title>Worker</title><script>navigator.serviceWorker.register('/sw.js')</script>`,
      );
    } else {
      res.end(
        `<title>Site</title><iframe src="http://localhost:${port}/frame?from=${from}"></iframe>`,
      );
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const port = (server.address() as AddressInfo).port;
  const app = await launch();
  try {
    const chrome = await chromeWindow(app);
    const navigate = (url: string) =>
      chrome.evaluate((target) => window.drift.navigate(target), url);
    const open = async (url: string, from: string, count: number) => {
      await navigate(url);
      await expect.poll(() => reports[from]?.length ?? 0).toBe(count);
      return reports[from][count - 1];
    };
    // The tracker's own, script-readable first-party cookie.
    await navigate(`http://localhost:${port}/first`);
    await expect(chrome.getByRole('tab', { name: 'Tracker' })).toBeVisible();
    const a1 = await open(`http://127.0.0.1:${port}/page?from=a`, 'a', 1);
    // Embedded, the tracker cannot read its first-party cookie…
    expect(a1.before).toBe('');
    expect(a1.blank).toBe(`${a1.after},,${a1.after},${a1.after}`);
    // …nor reach cookies by another way.
    expect(a1).toMatchObject({
      cookieStore: false,
      sharedWorker: 'undefined',
      worker: 'SecurityError',
    });
    // The cookie it sets from script works within the site, and goes along
    // with its requests there.
    expect(a1.after).toMatch(/^j=\w+$/);
    expect(a1.sent).toBe(a1.after);
    const a2 = await open(`http://127.0.0.1:${port}/page?from=a`, 'a', 2);
    expect(a2.before).toBe(a1.after);
    // On another site it starts empty, so it cannot link the two visits.
    const b1 = await open(`http://site.localhost:${port}/page?from=b`, 'b', 1);
    expect(b1.before).toBe('');
    // A site's own service worker sends the tracker only its cookie for that site.
    await navigate(`http://127.0.0.1:${port}/worker-page`);
    await expect.poll(() => workerCookies.length).toBeGreaterThan(0);
    expect(workerCookies.at(-1)).toBe(a2.after);
  } finally {
    await app.close();
    server.close();
  }
});
