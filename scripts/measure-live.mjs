import { expect } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts';
import { sites as liveSites } from './benchmark-sites.mjs';
import { createServer } from 'node:http';
if (process.platform !== 'win32')
  throw Error('Windows process counters required');
const root = path.resolve('test-results', 'installed-' + Date.now());
await mkdir(root, { recursive: true });
console.log(root);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Repeatable Drift-only workload for comparing builds under identical content.
const local = process.env.DRIFT_LOCAL_PROFILE === '1';
// Separate diagnostic. Never collect garbage in a browsing comparison.
const feed = process.env.DRIFT_FEED_PROFILE === '1';
if (feed && !local)
  throw Error('Use the local fixture for the feed diagnostic');
let sites = liveSites;
let server;
if (local) {
  const html = Array.from(
    { length: 2500 },
    (_, i) =>
      '<a class="row item" id="r' +
      i +
      '" href="/item/' +
      i +
      '">Local item ' +
      i +
      '</a><br>',
  ).join('');
  server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(
      '<!doctype html><title>Local fixture</title><link rel="icon" href="data:,">' +
        html,
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.unref();
  sites = liveSites.map(
    (_, i) => 'http://127.0.0.1:' + server.address().port + '/page/' + i,
  );
}
const results = { date: new Date().toISOString(), sites, readings: [] };
const reduceGraphicsMemory = process.env.DRIFT_REDUCE_GRAPHICS === '1';
const paths = {
  Brave: 'BraveSoftware/Brave-Browser/Application/brave.exe',
  Chrome: 'Google/Chrome/Application/chrome.exe',
};
// Attach directly so automation cannot give every background page focus.
async function connect(profile) {
  let port, endpoint;
  await expect
    .poll(
      async () => {
        try {
          [port, endpoint] = (
            await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')
          )
            .trim()
            .split(/\r?\n/);
          return !!endpoint;
        } catch {
          return false;
        }
      },
      { timeout: 18000 },
    )
    .toBe(true);
  const ws = new WebSocket('ws://127.0.0.1:' + port + endpoint);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let seq = 0;
  const pending = new Map();
  ws.onclose = () => {
    for (const r of pending.values()) {
      clearTimeout(r.timer);
      r.reject(Error('Browser closed'));
    }
    pending.clear();
  };
  ws.onmessage = (e) => {
    const { id, result, error } = JSON.parse(e.data);
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    clearTimeout(request.timer);
    if (error) request.reject(new Error(error.message));
    else request.resolve(result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('Timeout ' + method));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const targets = async () =>
    (await send('Target.getTargets')).targetInfos.filter(
      (t) => t.type === 'page',
    );
  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const call = (method, params) => send(method, params, sessionId);
    return {
      targetId,
      call,
      evaluate: async (fn, arg) => {
        const { result, exceptionDetails } = await call('Runtime.evaluate', {
          expression: '(' + fn.toString() + ')(' + JSON.stringify(arg) + ')',
          awaitPromise: true,
          returnByValue: true,
        });
        if (exceptionDetails)
          throw Error(
            exceptionDetails.exception?.description ?? exceptionDetails.text,
          );
        return result.value;
      },
    };
  }
  return { targets, attach, send, close: () => ws.close() };
}
const inspect = (page) =>
  page
    .evaluate(() => ({
      visible: document.visibilityState,
      url: location.href,
      title: document.title,
      chars: document.body?.innerText.trim().length,
      stamp: performance.timeOrigin,
      discarded: document.wasDiscarded,
      ready: document.readyState,
    }))
    .catch(() => null);
async function bench(name) {
  const drift = !paths[name],
    profile = path.join(root, name);
  const exe = drift
    ? process.env.DRIFT_BINARY ||
      path.join(process.env.LOCALAPPDATA, 'Programs/Drift/Drift.exe')
    : path.join(process.env.ProgramFiles, paths[name]);
  await mkdir(profile);
  if (local) {
    if (!drift) throw Error('Local profiling requires Drift');
    const history = Array.from({ length: 5000 }, (_, i) => ({
      url: 'https://example.org/' + i,
      title: 'Saved page ' + i,
      visits: 1,
      lastVisited: 5000 - i,
    }));
    await writeFile(
      path.join(profile, 'library.json'),
      JSON.stringify({ library: { history, bookmarks: [] } }),
    );
  }
  if (drift)
    await writeFile(
      path.join(profile, 'settings.json'),
      JSON.stringify({
        settings: {
          ...DEFAULT_SETTINGS,
          visualMode: name,
          reduceGraphicsMemory,
          performanceTabLimit: 0,
        },
      }),
    );
  const child = spawn(
    exe,
    [
      '--disable-backgrounding-occluded-windows',
      '--disable-features=CalculateNativeWinOcclusion',
      '--user-data-dir=' + profile,
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--window-size=1320,860',
      '--no-first-run',
      '--no-default-browser-check',
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
  let browser, chrome;
  try {
    browser = await connect(profile);
    const cdp = browser;
    const version = await cdp.send('Browser.getVersion');
    const readGraphics = async () => {
      const { gpu } = await cdp.send('SystemInfo.getInfo');
      return {
        compositing: gpu.featureStatus?.gpu_compositing,
        rasterization: gpu.featureStatus?.rasterization,
        webgl: gpu.featureStatus?.webgl,
        videoDecode: gpu.featureStatus?.video_decode,
        renderer: gpu.auxAttributes?.glRenderer,
        backend: gpu.auxAttributes?.skiaBackendType,
      };
    };
    const graphics = await readGraphics();
    console.log(name, graphics);
    const find = async (predicate) => {
      let t;
      await expect
        .poll(async () => !!(t = (await browser.targets()).find(predicate)), {
          timeout: 20000,
        })
        .toBe(true);
      return t.targetId;
    };
    if (drift) {
      chrome = await browser.attach(
        await find((t) => t.url.endsWith('/renderer/index.html')),
      );
      const prefs = await chrome.evaluate(
        async () => (await window.drift.getState()).settings,
      );
      expect(prefs.visualMode).toBe(name);
      expect(prefs.reduceGraphicsMemory).toBe(reduceGraphicsMemory);
      expect(prefs.performanceTabLimit).toBe(0);
    }
    const pages = [],
      first = [];
    const counters = async () =>
      (await cdp.send('SystemInfo.getProcessInfo')).processInfo;
    const elapsedCpu = async (start) =>
      (await counters()).reduce((total, p) => {
        const previous = start.find((q) => q.id === p.id);
        return total + p.cpuTime - (previous?.cpuTime ?? 0);
      }, 0);
    let start = local ? await counters() : null;
    for (const [i, url] of sites.entries()) {
      let page;
      if (drift) {
        if (i) await chrome.evaluate(() => window.drift.action('new-tab'));
        const id = await find((t) => t.url === 'drift://newtab/');
        await chrome.evaluate((url) => window.drift.navigate(url), url);
        page = await browser.attach(id);
      } else {
        const id = i
          ? (await browser.send('Target.createTarget', { url: 'about:blank' }))
              .targetId
          : await find(() => true);
        page = await browser.attach(id);
        await page.call('Page.navigate', { url });
      }
      await expect
        .poll(
          async () => {
            const p = await inspect(page);
            return (
              p &&
              p.ready === 'complete' &&
              (local ? p.url === url : p.url.startsWith('https:')) &&
              p.chars >= 180
            );
          },
          { timeout: 33000, intervals: [200, 400, 700] },
        )
        .toBeTruthy();
      pages.push(page);
      first.push(await inspect(page));
      console.log(name, i + 1, first[i]?.title.slice(0, 45), first[i]?.chars);
      if (i !== 0 && i !== 11) continue;
      // On Windows a covered test window can mark even the selected site
      // hidden. Keep only that site foregrounded for each measurement.
      await page.call('Emulation.setFocusEmulationEnabled', { enabled: true });
      await wait(local ? 3000 : i === 0 ? 15000 : 7000);
      const loadCpuSeconds = local ? await elapsedCpu(start) : undefined;
      const before = await Promise.all(pages.map(inspect));
      if (feed) {
        const retained = async () => {
          await page.call('HeapProfiler.collectGarbage');
          return (await page.call('Runtime.getHeapUsage')).usedSize;
        };
        const initialBytes = await retained();
        const initial = await counters();
        const items = await page.evaluate(async () => {
          const host = document.createElement('div');
          document.body.prepend(host);
          for (let n = 0; n < 40; n++) {
            let html = '';
            for (let j = 0; j < 1000; j++) {
              const id = n * 1000 + j;
              html +=
                '<a id="post-' +
                id +
                '" href="/news/' +
                id +
                '/article-about-a-local-test-feed-with-changing-links">item</a>';
            }
            host.innerHTML = html;
            await new Promise((resolve) => setTimeout(resolve, 65));
          }
          host.remove();
          return 40000;
        });
        await wait(1200);
        const cpuSeconds = await elapsedCpu(initial);
        const finalBytes = await retained();
        const end = await inspect(page);
        expect(end.stamp).toBe(before[0].stamp);
        expect(end.visible).toBe('visible');
        expect(end.chars).toBe(before[0].chars);
        const report = {
          date: results.date,
          name,
          graphics,
          items,
          initialBytes,
          finalBytes,
          cpuSeconds,
        };
        console.log('Feed', report);
        await writeFile(
          path.join(root, name + '-feed.json'),
          JSON.stringify(report, null, 2),
        );
        return;
      }
      const roles = (await cdp.send('SystemInfo.getProcessInfo')).processInfo;
      const sampleMemory = () =>
        JSON.parse(
          execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `
 $rootId=${child.pid}
 $cores=[Environment]::ProcessorCount
 $timer=[Diagnostics.Stopwatch]::StartNew()
 $data=foreach($k in 1..${local ? 5 : 7}){
 $procs=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId
 $ids=@($rootId)
 do{$next=@($procs | Where-Object {$ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId} | ForEach-Object {$_.ProcessId});$ids+=$next}while($next.Count)
 $p=@(Get-CimInstance Win32_PerfRawData_PerfProc_Process | Where-Object {$ids -contains $_.IDProcess})
 $cpu=@{};foreach($proc in $p){$cpu["$($proc.IDProcess)"]=[double]$proc.PercentProcessorTime/1e7}
 [pscustomobject]@{time=$timer.Elapsed.TotalSeconds;ids=$ids.Count;count=$p.Count;cpu=$cpu;resident=[math]::Round(($p|Measure-Object WorkingSetPrivate -Sum).Sum/1MB);perProcess=@($p|ForEach-Object {"$($_.IDProcess):$([math]::Round($_.WorkingSetPrivate/1MB))"});committed=[math]::Round(($p|Measure-Object PrivateBytes -Sum).Sum/1MB)}
 if($k -lt ${local ? 5 : 7}){Start-Sleep -Milliseconds ${local ? 500 : 1200}}
 }
 # Sample GPU allocations separately, outside the CPU timing window.
 $allocations=$null
 try{
 $adapters=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -ErrorAction Stop | Where-Object { $_.Name -match '^pid_([0-9]+)_' -and $ids -contains [int]$Matches[1] })
 if($adapters.Count){$allocations=[pscustomobject]@{dedicatedMiB=[math]::Round(($adapters|Measure-Object DedicatedUsage -Sum).Sum/1MB);sharedMiB=[math]::Round(($adapters|Measure-Object SharedUsage -Sum).Sum/1MB)}}
 }catch{}
 [pscustomobject]@{cores=$cores;data=$data;graphicsMemory=$allocations}|ConvertTo-Json -Depth 5 -Compress
 `,
            ],
            { encoding: 'utf8', windowsHide: true },
          ),
        );
      const samples = sampleMemory();
      const after = await Promise.all(pages.map(inspect));
      const graphicsAfter = await readGraphics();
      if (process.env.DRIFT_REQUIRE_GPU === '1') {
        for (const status of [graphics, graphicsAfter])
          for (const feature of [
            'compositing',
            'rasterization',
            'webgl',
            'videoDecode',
          ])
            expect(
              status[feature],
              feature + ' must remain accelerated',
            ).toMatch(/^enabled/);
      }
      await page.call('Emulation.setFocusEmulationEnabled', { enabled: false });
      let switchCpuSeconds;
      if (local && i === 11) {
        const initial = await counters();
        await chrome.evaluate(async () => {
          const { tabs } = await window.drift.getState();
          for (let n = 0; n < 24; n++) {
            await window.drift.tab({ type: 'select', id: tabs[n % 12].id });
            await new Promise((resolve) => setTimeout(resolve, 150));
          }
        });
        await wait(800);
        switchCpuSeconds = await elapsedCpu(initial);
        for (const [k, p] of pages.entries())
          expect((await inspect(p)).stamp).toBe(first[k].stamp);
      }
      if (local && i === 0) start = await counters();
      const awake = drift
        ? await chrome.evaluate(
            async () =>
              (await window.drift.getState()).tabs.filter(
                (t) => !t.unloaded && !t.error,
              ).length,
          )
        : (await browser.targets()).length;
      const data = samples.data.filter(
        (r) => r.count === r.ids && r.resident > 0,
      );
      if (data.length < 3) throw Error('Missing process counters');
      const med = (key) => {
        const sorted = data.map((r) => r[key]).sort((a, b) => a - b);
        const middle = Math.floor(sorted.length / 2);
        return sorted.length % 2
          ? sorted[middle]
          : (sorted[middle - 1] + sorted[middle]) / 2;
      };
      let cpu = 0;
      for (let j = 1; j < data.length; j++)
        for (const [pid, time] of Object.entries(data[j].cpu))
          cpu += time - (data[j - 1].cpu[pid] ?? time);
      const valid =
        awake === i + 1 &&
        [before, after].every((list) =>
          list.every((p, n) => p?.visible === (n === i ? 'visible' : 'hidden')),
        ) &&
        after.every(
          (x, k) =>
            x &&
            x.ready === 'complete' &&
            !x.discarded &&
            x.chars >= 180 &&
            x.stamp === before[k]?.stamp &&
            x.stamp === first[k]?.stamp &&
            !/access denied|captcha|just a moment|page not found|forbidden|verify you/i.test(
              x.title,
            ),
        ) &&
        data.every((r) => r.count === r.ids && r.resident > 0);
      const summary = {
        loadCpuSeconds,
        switchCpuSeconds,
        name,
        reduceGraphicsMemory: drift && reduceGraphicsMemory,
        tabs: i + 1,
        awake,
        valid,
        resident: med('resident'),
        committed: med('committed'),
        cpu: +(
          (cpu * 100) /
          (data.at(-1).time - data[0].time) /
          samples.cores
        ).toFixed(3),
      };
      console.log('RESULT', summary);
      if (!valid) process.exitCode = 1;
      if (local && i === 11) {
        const start = await counters();
        await chrome.evaluate(() => window.drift.action('show-history'));
        await expect
          .poll(
            () =>
              chrome.evaluate(
                () => document.querySelectorAll('.library-row').length,
              ),
            { timeout: 15000 },
          )
          .toBeGreaterThan(0);
        await wait(1000);
        const rows = await chrome.evaluate(
          () => document.querySelectorAll('.library-row').length,
        );
        const cpuSeconds = await elapsedCpu(start);
        const historySamples = sampleMemory();
        const complete = historySamples.data
          .filter((s) => s.count === s.ids)
          .map((s) => s.resident)
          .sort((a, b) => a - b);
        if (complete.length < 3) throw Error('Incomplete History samples');
        results.history = {
          rows,
          cpuSeconds,
          resident:
            (complete[Math.floor((complete.length - 1) / 2)] +
              complete[Math.floor(complete.length / 2)]) /
            2,
          samples: historySamples,
        };
        console.log('History', rows, cpuSeconds, results.history.resident);
        await chrome.evaluate(() => window.drift.closeOverlay());
      }
      results.readings.push({
        ...summary,
        selectedPageFocus: true,
        first: [...first],
        version: version.product,
        graphics,
        graphicsAfter,
        roles,
        before,
        after,
        samples,
      });
      await writeFile(
        path.join(root, 'results.json'),
        JSON.stringify(results, null, 2),
      );
    }
  } finally {
    if (chrome)
      await chrome.evaluate(() => window.drift.action('close')).catch(() => {});
    else if (browser) await browser.send('Browser.close').catch(() => {});
    browser?.close();
    await wait(1200);
    if (child.exitCode === null) child.kill();
  }
}
const names = process.argv.slice(2);
if (
  !names.length ||
  names.some(
    (n) =>
      !['performance', 'balance', 'appearance', 'Brave', 'Chrome'].includes(n),
  ) ||
  new Set(names).size !== names.length
)
  throw Error(
    'Choose one or more of performance balance appearance Brave Chrome',
  );
for (const name of names)
  try {
    await bench(name);
  } catch (e) {
    console.log(name, e.message.slice(0, 500));
    process.exitCode = 1;
  }
