import { _electron as electron, chromium, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts';
import { sites } from './benchmark-sites.mjs';
if (process.platform !== 'win32')
  throw new Error('This benchmark uses Windows process memory counters.');
const args = process.argv.slice(2);
const names = args.filter((x) => x !== '--local');
if (
  !names.length ||
  new Set(names).size !== names.length ||
  names.some((name) => !['Drift', 'Chrome', 'Brave'].includes(name))
)
  throw new Error(
    'Usage: node scripts/measure-awake.mjs [--local] Drift Chrome Brave',
  );
const root = path.resolve('test-results', 'awake-' + Date.now());
await mkdir(root, { recursive: true });
console.log(root);
const local = args.includes('--local');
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
if (local) await new Promise((r) => server.listen(0, '127.0.0.1', r));
const urls = local
  ? sites.map(
      (_, i) => 'http://127.0.0.1:' + server.address().port + '/' + (i + 1),
    )
  : sites;
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const results = { date: new Date().toISOString(), urls, samples: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const binaries = {
  Chrome: 'Google/Chrome/Application/chrome.exe',
  Brave: 'BraveSoftware/Brave-Browser/Application/brave.exe',
};
async function inspect(page) {
  return page
    .evaluate(() => ({
      url: location.href,
      title: document.title,
      chars: document.body?.innerText.trim().length || 0,
      ready: document.readyState,
      discarded: document.wasDiscarded,
      stamp: performance.timeOrigin,
    }))
    .catch(() => null);
}
async function bench(browser) {
  const profile = path.join(root, browser);
  let app, ctx, shell, cdp, version;
  const pages = [],
    first = [];
  try {
    if (browser === 'Drift') {
      await mkdir(profile, { recursive: true });
      await writeFile(
        path.join(profile, 'settings.json'),
        JSON.stringify({
          settings: {
            ...DEFAULT_SETTINGS,
            visualMode: 'performance',
            performanceTabLimit: 0,
            sleepOnlyWhenLowMemory: true,
          },
        }),
      );
      app = await electron.launch({
        args: [
          process.env.DRIFT_BENCH_APP || '.',
          '--user-data-dir=' + profile,
        ],
        env,
      });
      await expect
        .poll(
          () =>
            !!(shell = app
              .windows()
              .find((p) => p.url().includes('/renderer/index.html'))),
          { timeout: 15000 },
        )
        .toBe(true);
      await shell.waitForFunction(() => !!window.drift);
      const prefs = await shell.evaluate(
        async () => (await window.drift.getState()).settings,
      );
      expect(prefs.visualMode).toBe('performance');
      expect(prefs.performanceTabLimit).toBe(0);
      version = await app.evaluate(() => process.versions.chrome);
    } else {
      ctx = await chromium.launchPersistentContext(profile, {
        executablePath: path.join(process.env.ProgramFiles, binaries[browser]),
        headless: false,
        viewport: null,
        args: [
          '--window-size=1320,860',
          '--no-first-run',
          '--no-default-browser-check',
        ],
      });
      cdp = await ctx.browser().newBrowserCDPSession();
      version = ctx.browser().version();
    }
    for (const [i, url] of urls.entries()) {
      let p;
      if (app) {
        if (i) await shell.evaluate(() => window.drift.action('new-tab'));
        await expect
          .poll(
            () =>
              app.evaluate(({ webContents }) =>
                webContents
                  .getAllWebContents()
                  .some(
                    (page) =>
                      page.getURL() === 'drift://newtab/' && !page.isLoading(),
                  ),
              ),
            { timeout: 15000 },
          )
          .toBe(true);
        await shell.evaluate((url) => window.drift.navigate(url), url);
        if (
          await shell.evaluate(
            async () => !!(await window.drift.getState()).error,
          )
        ) {
          console.log('Retrying failed navigation', url);
          await shell.evaluate((url) => window.drift.navigate(url), url);
        }
        await expect
          .poll(
            () =>
              !!(p = app
                .windows()
                .find((w) => !pages.includes(w) && /^https?:/.test(w.url()))),
            { timeout: 16000 },
          )
          .toBe(true);
        await p.waitForLoadState('domcontentloaded', { timeout: 15000 });
      } else {
        p = i ? await ctx.newPage() : ctx.pages()[0];
        await p
          .goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 })
          .catch(async () => {
            console.log('Retrying failed navigation', url);
            await p.goto(url, {
              waitUntil: 'domcontentloaded',
              timeout: 25000,
            });
          });
      }
      await p.waitForLoadState('load', { timeout: 12000 }).catch(() => {});
      pages.push(p);
      first.push(await inspect(p));
      console.log(
        browser,
        i + 1,
        first[i]?.title?.slice(0, 55),
        first[i]?.chars,
      );
      if (i !== 0 && i !== 11) continue;
      await sleep(5000);
      const checks = await Promise.all(pages.map(inspect));
      const state = app
        ? await shell.evaluate(async () =>
            (await window.drift.getState()).tabs.map(
              ({ unloaded, error, url }) => ({ unloaded, error, url }),
            ),
          )
        : null;
      const awake = app
        ? state.filter((t) => !t.unloaded).length
        : ctx.pages().length;
      if (state?.some((t) => t.error))
        console.log(
          'Page errors',
          state.filter((t) => t.error),
        );
      const valid =
        !state?.some((t) => t.error) &&
        awake === i + 1 &&
        checks.every(
          (x, n) =>
            x &&
            x.chars >= 180 &&
            x.ready === 'complete' &&
            !x.discarded &&
            x.stamp === first[n]?.stamp &&
            !/just a moment|captcha|access denied|verify you|forbidden|browser check|page not found|error 40/i.test(
              x.title,
            ),
        );
      // Site isolation may release spare renderer processes while measuring.
      // Refresh the browser inventory before each sample and reject partial reads.
      const readings = [];
      for (let attempt = 0; attempt < 6 && readings.length < 3; attempt++) {
        const ids = app
          ? await app.evaluate(({ app }) =>
              app.getAppMetrics().map((x) => x.pid),
            )
          : (await cdp.send('SystemInfo.getProcessInfo')).processInfo.map(
              (x) => x.id,
            );
        const reading = JSON.parse(
          execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `$ids = @(${ids.join(',')})
              $p = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids -contains $_.IDProcess })
              [pscustomobject]@{
                count = $p.Count
                committed = [math]::Round(($p | Measure-Object PrivateBytes -Sum).Sum / 1MB)
                resident = [math]::Round(($p | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB)
              } | ConvertTo-Json -Compress`,
            ],
            { encoding: 'utf8' },
          ),
        );
        if (reading.count === ids.length && reading.resident > 0)
          readings.push(reading);
        if (readings.length < 3) await sleep(850);
      }
      const median = (key) =>
        readings.map((r) => r[key]).sort((a, b) => a - b)[1];
      const privateMiB = median('committed');
      const residentMiB = median('resident');
      const after = await Promise.all(pages.map(inspect));
      const complete =
        readings.length === 3 &&
        after.every(
          (x, n) => x && !x.discarded && x.stamp === checks[n]?.stamp,
        );
      results.samples.push({
        browser,
        version,
        tabs: i + 1,
        awake,
        valid: valid && complete,
        privateMiB,
        residentMiB,
        readings,
        checks,
        state,
      });
      await writeFile(
        path.join(root, 'results.json'),
        JSON.stringify(results, null, 2),
      );
      console.log(
        'RESULT',
        browser,
        i + 1,
        awake,
        valid && complete,
        privateMiB,
        residentMiB,
      );
    }
  } finally {
    await app?.close();
    await ctx?.close();
  }
}
try {
  for (const name of names) {
    try {
      await bench(name);
    } catch (error) {
      console.error(name, error);
      process.exitCode = 1;
    }
  }
  if (
    results.samples.length !== 2 * names.length ||
    results.samples.some((s) => !s.valid)
  )
    process.exitCode = 1;
} finally {
  server.close();
}
