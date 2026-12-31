import { _electron as electron, chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

if (process.platform !== 'win32')
  throw new Error('This comparison uses Windows private bytes.');
const root = path.resolve('test-results', 'local-ram-' + Date.now());
await mkdir(root, { recursive: true });
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(
    '<!doctype html><title>Local ' +
      req.url +
      '</title><style>body{font:16px system-ui;margin:4rem}article{max-width:60ch}</style><article>' +
      '<p>Drift local browser benchmark with text, layout, and no external resources.</p>'.repeat(
        200,
      ) +
      '</article>',
  );
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const samples = [];
async function record(browser, ids, count, extra = {}) {
  const data = JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        '$p=Get-Process -Id ' +
          ids.join(',') +
          ' -ErrorAction SilentlyContinue; @{count=$p.Count;bytes=($p | Measure-Object PrivateMemorySize64 -Sum).Sum} | ConvertTo-Json -Compress',
      ],
      { encoding: 'utf8' },
    ),
  );
  const row = {
    browser,
    tabs: count,
    processes: data.count,
    privateMiB: Math.round(data.bytes / 1048576),
    ...extra,
  };
  samples.push(row);
  console.log(JSON.stringify(row));
  await writeFile(
    path.join(root, 'results.json'),
    JSON.stringify(samples, null, 2),
  );
}
const settle = () => new Promise((r) => setTimeout(r, 3000));
async function drift(mode) {
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + path.join(root, mode)],
    env,
  });
  try {
    let shell;
    await expect
      .poll(
        () =>
          !!(shell = app
            .windows()
            .find((p) => p.url().includes('/renderer/index.html'))),
      )
      .toBe(true);
    await shell.waitForFunction(() => !!window.drift);
    if (mode !== 'default')
      await shell.evaluate(
        async (visualMode) =>
          window.drift.settings({
            ...(await window.drift.getState()).settings,
            visualMode,
          }),
        mode,
      );
    for (let i = 1; i <= 12; i++) {
      await shell.evaluate(
        async ({ i, origin }) => {
          if (i > 1) await window.drift.action('new-tab');
          await window.drift.navigate(origin + '/' + i);
        },
        { i, origin },
      );
      await shell.waitForFunction(
        async (url) => {
          const s = await window.drift.getState();
          return s.url === url && !s.loading && !s.error;
        },
        origin + '/' + i,
      );
      if (i === 1 || i === 12) {
        await settle();
        const metrics = await app.evaluate(({ app }) =>
          app.getAppMetrics().map((m) => ({
            id: m.pid,
            type: m.type,
            mb: Math.round(m.memory.privateBytes / 1024),
          })),
        );
        await record(
          'Drift ' + mode,
          metrics.map((m) => m.id),
          i,
          {
            metrics,
            awake: await shell.evaluate(
              async () =>
                (await window.drift.getState()).tabs.filter((t) => !t.unloaded)
                  .length,
            ),
          },
        );
      }
    }
  } finally {
    await app.close();
  }
}
try {
  for (const mode of process.argv.slice(2).filter((x) => x !== 'compare'))
    await drift(mode);
  if (process.argv.includes('compare'))
    for (const [name, file] of [
      ['Chrome', 'Google/Chrome/Application/chrome.exe'],
      ['Brave', 'BraveSoftware/Brave-Browser/Application/brave.exe'],
    ]) {
      const executablePath = path.join(process.env.ProgramFiles, file);
      if (!existsSync(executablePath)) continue;
      const ctx = await chromium.launchPersistentContext(
        path.join(root, name),
        {
          executablePath,
          headless: false,
          viewport: null,
          args: [
            '--window-size=1320,860',
            '--no-first-run',
            '--no-default-browser-check',
          ],
        },
      );
      try {
        const cdp = await ctx.browser().newBrowserCDPSession();
        for (let i = 1; i <= 12; i++) {
          const page = i === 1 ? ctx.pages()[0] : await ctx.newPage();
          await page.goto(origin + '/' + i);
          if (i === 1 || i === 12) {
            await settle();
            const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
            await record(
              name,
              processInfo.map((p) => p.id),
              i,
            );
          }
        }
      } finally {
        await ctx.close();
      }
    }
} finally {
  server.close();
  console.log(root);
}
