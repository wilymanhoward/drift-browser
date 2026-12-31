import { test, expect, _electron as electron } from '@playwright/test';
import { chromeWindow } from './helpers';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

test('visual modes apply live, survive restart and keep interacted pages awake', async () => {
  test.setTimeout(50000);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (pair): pair is [string, string] => pair[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Test</title><input autofocus>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const launch = () =>
    electron.launch({
      args: ['.', '--user-data-dir=' + test.info().outputPath('profile')],
      env,
    });
  let app = await launch();
  try {
    let chrome = await chromeWindow(app);
    const state = () => chrome.evaluate(() => window.drift.getState());
    const reducedGraphics = () =>
      app.evaluate(({ app }) =>
        app.commandLine.hasSwitch('disable-gpu-compositing'),
      );
    const transferCacheLimit = () =>
      app.evaluate(({ app }) =>
        app.commandLine.getSwitchValue('force-gpu-mem-discardable-limit-mb'),
      );
    expect((await state()).settings.visualMode).toBe('balance');
    if (process.platform === 'win32') {
      expect(await reducedGraphics()).toBe(false);
      expect(await transferCacheLimit()).toBe('64');
      const policy = await app.evaluate(({ app }) => ({
        enabled: app.commandLine.getSwitchValue('enable-features').split(','),
        features: app.commandLine.getSwitchValue('disable-features').split(','),
        flags: app.commandLine.getSwitchValue('js-flags'),
      }));
      expect(policy.enabled).toContain('SkiaGraphite');
      expect(policy.enabled).toContain('UseCompositorClockVSyncInterval');
      expect(policy.features).toEqual(
        expect.arrayContaining([
          'PartitionAllocLargeThreadCacheSize',
          'PartitionAllocLargeEmptySlotSpanRing',
          'PartitionAllocAdjustSizeWhenInForeground',
          'ScalableFrameEviction',
        ]),
      );
      expect(policy.flags).toContain(
        '--gc-memory-reducer-start-delay-ms=10000',
      );
    }
    await chrome.evaluate(() => window.drift.action('show-settings'));
    await chrome
      .getByRole('button', { name: 'Look and feel', exact: true })
      .click();
    if (process.platform === 'win32') {
      const adapter = chrome.getByRole('checkbox', {
        name: 'Prefer dedicated GPU when plugged in',
      });
      await expect(adapter).toBeChecked();
      await adapter.uncheck();
      await expect
        .poll(async () => (await state()).settings.preferDedicatedGPU)
        .toBe(false);
    }
    for (const [name, blur] of [
      ['Appearance', '24px'],
      ['Balance', '10px'],
      ['Performance', '0px'],
    ]) {
      await chrome.getByRole('radio', { name, exact: true }).check();
      await expect
        .poll(() =>
          chrome.evaluate(() =>
            getComputedStyle(document.documentElement)
              .getPropertyValue('--glass-blur')
              .trim(),
          ),
        )
        .toBe(blur);
      await chrome.screenshot({ path: 'test-results/mode-' + name + '.png' });
    }
    if (process.platform === 'win32') {
      const memory = chrome.getByRole('checkbox', {
        name: 'Reduce graphics memory',
      });
      await expect(memory).not.toBeChecked();
      await memory.check();
      await expect
        .poll(async () => (await state()).settings.reduceGraphicsMemory)
        .toBe(true);
    }
    await app.close();
    app = await launch();
    chrome = await chromeWindow(app);
    expect((await state()).settings.visualMode).toBe('performance');
    if (process.platform === 'win32') {
      expect((await state()).settings.preferDedicatedGPU).toBe(false);
      expect(
        await app.evaluate(({ app }) =>
          app.commandLine.hasSwitch('force_high_performance_gpu'),
        ),
      ).toBe(false);
    }
    if (process.platform === 'win32')
      expect(
        await app.evaluate(({ app }) =>
          app.commandLine.hasSwitch('disable-gpu'),
        ),
      ).toBe(true);
    if (process.platform === 'win32') {
      expect(await reducedGraphics()).toBe(true);
      expect(await transferCacheLimit()).toBe('');
      expect(
        await app.evaluate(({ app }) =>
          app.commandLine.getSwitchValue('enable-features').split(','),
        ),
      ).not.toContain('SkiaGraphite');
      expect(
        await app.evaluate(({ app }) =>
          app.commandLine.getSwitchValue('js-flags'),
        ),
      ).toBe('--optimize-for-size');
    }
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      const url = origin + '/' + i;
      await chrome.evaluate(async (url) => {
        await window.drift.action('new-tab');
        await window.drift.navigate(url);
      }, url);
      await chrome.waitForFunction(async (url) => {
        const s = await window.drift.getState();
        return s.url === url && !s.loading;
      }, url);
      ids.push((await state()).activeTabId);
      if (i === 0)
        await app.evaluate(({ webContents }, url) => {
          const p = webContents
            .getAllWebContents()
            .find((p) => p.getURL() === url)!;
          p.sendInputEvent({ type: 'keyDown', keyCode: 'X' });
          p.sendInputEvent({ type: 'char', keyCode: 'x' });
          p.sendInputEvent({ type: 'keyUp', keyCode: 'X' });
        }, url);
    }
    const sleeping = async () =>
      (await state()).tabs
        .filter((t) => t.unloaded && ids.includes(t.id))
        .map((t) => t.id);
    await expect.poll(sleeping).toEqual([ids[1]]);
    await chrome.evaluate(
      (id) => window.drift.tab({ type: 'select', id }),
      ids[1],
    );
    await expect.poll(async () => (await state()).url).toBe(origin + '/1');
    expect((await state()).tabs.find((t) => t.id === ids[0])?.unloaded).toBe(
      false,
    );
    // Turning the extra budget off keeps every document alive through
    // another round of tab switches, including previously sleeping tabs.
    await chrome.evaluate(async () => {
      const { settings } = await window.drift.getState();
      await window.drift.settings({ ...settings, performanceTabLimit: 0 });
    });
    for (const id of ids) {
      await chrome.evaluate(
        (id) => window.drift.tab({ type: 'select', id }),
        id,
      );
      await chrome.waitForFunction(
        async () => !(await window.drift.getState()).loading,
      );
    }
    for (let i = 7; i < 12; i++) {
      await chrome.evaluate(
        async (url) => {
          await window.drift.action('new-tab');
          await window.drift.navigate(url);
        },
        origin + '/' + i,
      );
      ids.push((await state()).activeTabId);
    }
    const documents = () =>
      app.evaluate(
        ({ webContents }, origin) =>
          webContents
            .getAllWebContents()
            .filter(
              (page) =>
                page.getURL().startsWith(origin + '/') && !page.isCrashed(),
            )
            .map((page) => page.id)
            .sort((a, b) => a - b),
        origin,
      );
    const live = await documents();
    expect(live).toHaveLength(12);
    for (const id of ids)
      await chrome.evaluate(
        (id) => window.drift.tab({ type: 'select', id }),
        id,
      );
    expect(await documents()).toEqual(live);
    expect(await sleeping()).toEqual([]);
  } finally {
    await app.close();
    server.close();
  }
});
