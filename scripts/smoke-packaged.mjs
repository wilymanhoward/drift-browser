import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { verifyFuses } from './verify-fuses.mjs';

const exe = path.resolve(process.argv[2] ?? 'release/win-unpacked/Drift.exe');
await verifyFuses(exe);
const profile = path.resolve('test-results', 'packaged-' + Date.now());
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.DRIFT_WELCOME;
// Production disables Node's inspector. Use Chromium's debugging connection
// only for this isolated, temporary profile. Keep the packaged fuses intact.
for (const first of [true, false]) {
  const child = spawn(
    exe,
    [
      '--user-data-dir=' + profile,
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
    ],
    { env, windowsHide: true, stdio: 'ignore' },
  );
  const exited = once(child, 'exit');
  let browser, chrome;
  try {
    await expect
      .poll(
        async () => {
          try {
            const port = await readFile(
              path.join(profile, 'DevToolsActivePort'),
              'utf8',
            );
            const [number, endpoint] = port.trim().split(/\r?\n/);
            browser = await chromium.connectOverCDP(
              'ws://127.0.0.1:' + number + endpoint,
              { timeout: 2000 },
            );
            return true;
          } catch {
            return false;
          }
        },
        { timeout: 18000 },
      )
      .toBe(true);
    const pages = () => browser.contexts()[0].pages();
    await expect
      .poll(
        () => {
          chrome = pages().find((p) =>
            p.url().endsWith('/renderer/index.html'),
          );
          return !!chrome;
        },
        { timeout: 10000 },
      )
      .toBe(true);
    await expect(
      chrome.locator('aside footer').getByLabel('Shields'),
    ).toHaveCount(0);
    if (!first)
      await chrome.evaluate(async () => {
        const state = await window.drift.getState();
        const home = state.tabs.find((t) => t.url === 'drift://newtab/');
        if (home) await window.drift.tab({ type: 'select', id: home.id });
      });
    await expect
      .poll(() => pages().some((p) => p.url() === 'drift://newtab/'))
      .toBe(true);
    const page = pages().find((p) => p.url() === 'drift://newtab/');
    if (first) {
      await expect(page.locator('h1')).toHaveText('Welcome to Drift');
      await expect(page.locator('h1')).toHaveCSS('font-family', /Newsreader/);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await page.screenshot({ path: 'test-results/welcome-packaged.png' });
      await page.locator('#name').fill('River');
      await page.locator('#intro .begin').click();
      await expect(page.locator('#guide')).toBeVisible();
      await page.screenshot({ path: 'test-results/guide-packaged.png' });
      await page.locator('#guide .begin').click({ noWaitAfter: true });
    }
    await expect(page.locator('.greeting')).toContainText('River');
    await expect
      .poll(() =>
        page.evaluate(
          () => getComputedStyle(document.querySelector('main')).backdropFilter,
        ),
      )
      .toBe('none');
    await chrome.evaluate(() => window.drift.action('show-settings'));
    const categories = chrome.getByRole('navigation', {
      name: 'Settings categories',
    });
    await categories
      .getByRole('button', { name: 'Profile', exact: true })
      .click({ timeout: 5000 });
    await expect(chrome.getByLabel('Greeting name')).toHaveValue('River');
    await categories
      .getByRole('button', { name: 'Privacy and security' })
      .click();
    await expect(
      chrome.getByRole('heading', { name: 'Shields', exact: true }),
    ).toBeVisible();
    await expect(chrome.getByRole('dialog', { name: 'Shields' })).toHaveCount(
      0,
    );
    await categories.getByRole('button', { name: 'Look and feel' }).click();
    await expect(
      chrome.getByLabel('Glass effect', { exact: true }),
    ).toBeChecked();
    await categories.getByRole('button', { name: 'Browser tools' }).click();
    await expect(
      chrome.getByRole('button', { name: 'Downloads', exact: true }),
    ).toBeVisible();
    console.log(first ? 'First launch passed' : 'Profile restart passed');
  } finally {
    await chrome?.evaluate(() => window.drift.action('close')).catch(() => {});
    await browser?.close();
    if (child.exitCode === null) {
      const timer = setTimeout(() => child.kill(), 4000);
      await exited;
      clearTimeout(timer);
    }
  }
}
