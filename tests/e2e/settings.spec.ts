import { test, expect, _electron as electron } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { chromeWindow } from './helpers';
test('settings apply live, export/import, and survive restart', async () => {
  const profile = test.info().outputPath('profile');
  const file = test.info().outputPath('settings-export.json');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (x): x is [string, string] => x[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = () =>
    electron.launch({ args: ['.', `--user-data-dir=${profile}`], env });
  let app = await launch();
  try {
    let chrome = await chromeWindow(app);
    const category = (name: string) =>
      chrome
        .getByRole('navigation', { name: 'Settings categories' })
        .getByRole('button', { name, exact: true })
        .click();
    const initial = await chrome.evaluate(() => window.drift.getState());
    await expect(chrome.locator('aside footer button')).toHaveCount(1);
    await expect(
      chrome.locator('aside footer').getByLabel('Shields'),
    ).toHaveCount(0);
    await expect(
      chrome.locator('aside footer').getByLabel('Settings'),
    ).toBeVisible();
    await expect(chrome.locator('.workspace-switcher')).toHaveCount(0);
    await chrome.evaluate(() => window.drift.action('show-settings'));
    await expect(
      chrome.getByRole('main', { name: 'Settings', exact: true }),
    ).toBeVisible();
    await chrome.getByLabel('Find in Settings', { exact: true }).fill('corner');
    await expect(
      chrome.getByLabel('Corner radius', { exact: true }),
    ).toBeVisible();
    await chrome
      .getByLabel('Find in Settings', { exact: true })
      .fill('no-such-preference');
    await expect(
      chrome.getByText('No settings found. Try a different word.'),
    ).toBeVisible();
    await chrome.getByLabel('Clear settings search', { exact: true }).click();
    expect((await chrome.evaluate(() => window.drift.getState())).url).toBe(
      'drift://settings/',
    );
    expect(
      (await chrome.evaluate(() => window.drift.getState())).tabs,
    ).toHaveLength(initial.tabs.length + 1);
    await chrome.evaluate(
      (id) => window.drift.tab({ type: 'select', id }),
      initial.activeTabId,
    );
    await expect(
      chrome.getByRole('main', { name: 'Settings', exact: true }),
    ).toHaveCount(0);
    await chrome.evaluate(() => window.drift.action('show-settings'));
    await category('Browser tools');
    await expect(
      chrome.getByRole('button', { name: 'Downloads', exact: true }),
    ).toBeVisible();
    await expect(
      chrome.getByRole('button', { name: 'Workspaces', exact: true }),
    ).toBeVisible();
    await chrome.screenshot({ path: 'test-results/minimal-settings.png' });
    await category('Look and feel');
    for (const selector of [
      '.tab-row.active',
      '.settings-card',
      '.settings-category',
      '.visual-modes span',
      '.topbar .address',
    ]) {
      await expect(chrome.locator(selector).first()).toHaveCSS(
        'border-radius',
        '11px',
      );
    }
    await chrome.getByLabel('Theme', { exact: true }).selectOption('dark');
    await expect
      .poll(() =>
        chrome.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue('--text')
            .trim(),
        ),
      )
      .toBe('#ededeb');
    for (const [label, value, key] of [
      ['Collapsed width', '56', 'collapsedWidth'],
      ['Expanded width', '248', 'expandedWidth'],
      ['Corner radius', '12', 'radius'],
    ] as const) {
      await chrome.getByLabel(label, { exact: true }).fill(value);
      await expect
        .poll(() =>
          chrome.evaluate(
            (key) => window.drift.getState().then((s) => s.settings[key]),
            key,
          ),
        )
        .toBe(Number(value));
    }
    await expect(chrome.locator('.settings-card').first()).toHaveCSS(
      'border-radius',
      '18px',
    );
    await chrome.getByLabel('Glass effect', { exact: true }).click();
    await expect
      .poll(() =>
        chrome.evaluate(() =>
          window.drift.getState().then((s) => s.settings.glassEffect),
        ),
      )
      .toBe(false);
    await chrome.getByLabel('Glass effect', { exact: true }).click();
    const accent = chrome.getByRole('button', { name: 'Accent', exact: true });
    await accent.click();
    const picker = chrome.getByRole('dialog', { name: 'Accent picker' });
    await picker.getByLabel('Hex color').fill('#777777');
    await picker.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(accent).toContainText('#777777');
    await accent.click();
    await picker.getByLabel('Hex color').fill('#112233');
    await picker.getByRole('button', { name: 'Cancel' }).click();
    await expect(accent).toContainText('#777777');
    await chrome.getByLabel('Density', { exact: true }).selectOption('compact');
    await chrome
      .getByLabel('Keep sidebar collapsed', { exact: true })
      .uncheck();
    for (const [label, key] of [
      ['Inset web content', 'contentInset'],
      ['Content shadow', 'contentShadow'],
      ['Expand sidebar on hover', 'hoverExpand'],
    ] as const) {
      const previous = (await chrome.evaluate(() => window.drift.getState()))
        .settings[key];
      await chrome.getByLabel(label, { exact: true }).click();
      await expect
        .poll(() =>
          chrome.evaluate(
            (key) => window.drift.getState().then((s) => s.settings[key]),
            key,
          ),
        )
        .toBe(!previous);
      await chrome.getByLabel(label, { exact: true }).click();
      await expect
        .poll(() =>
          chrome.evaluate(
            (key) => window.drift.getState().then((s) => s.settings[key]),
            key,
          ),
        )
        .toBe(previous);
    }
    await category('Tabs and workspaces');
    await chrome
      .getByLabel('Sleep tabs only when memory is low', { exact: true })
      .uncheck();
    await chrome.getByLabel('Unload minutes', { exact: true }).fill('20');
    await category('General');
    await chrome.getByLabel('Startup', { exact: true }).selectOption('new-tab');
    await chrome.getByLabel('Startup', { exact: true }).selectOption('restore');
    await category('Search');
    await chrome
      .getByLabel('Search engine', { exact: true })
      .selectOption('custom');
    await chrome
      .getByLabel('Custom search URL', { exact: true })
      .fill('https://www.google.com/search?q={query}&safe=active');
    await chrome.getByLabel('Custom search URL', { exact: true }).press('Tab');
    const wallpaper = test.info().outputPath('wallpaper.png');
    const png = await app.evaluate(({ nativeImage }) =>
      Array.from(
        nativeImage
          .createFromBitmap(Buffer.alloc(16, 255), { width: 2, height: 2 })
          .toPNG(),
      ),
    );
    await writeFile(wallpaper, Buffer.from(png));
    await app.evaluate(({ dialog }, wallpaper) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [wallpaper],
      });
    }, wallpaper);
    await category('Home');
    const background = (name: string) =>
      chrome.getByRole('button', { name, exact: true });
    await expect(background('Horizon')).toHaveAttribute('aria-pressed', 'true');
    await background('Plain').click();
    await expect(background('Plain')).toHaveAttribute('aria-pressed', 'true');
    const home = app.windows().find((p) => p.url() === 'drift://newtab/')!;
    const checkHome = async (mode: 'photo' | 'plain') => {
      await chrome.evaluate(
        (id) => window.drift.tab({ type: 'select', id }),
        initial.activeTabId,
      );
      await expect(home.locator('html')).toHaveAttribute(
        'data-background',
        mode,
      );
      await expect(home.locator('.shore')).toHaveCount(0);
      await expect(home.locator('body')).toHaveCSS(
        'background-image',
        mode === 'plain' ? 'none' : /^url\("data:image\/png/,
      );
      await home.locator('.gear').click({ noWaitAfter: true });
      await expect(background('Photo')).toBeVisible();
    };
    await checkHome('plain');
    await chrome
      .getByRole('button', { name: 'Choose wallpaper', exact: true })
      .click();
    await expect(
      chrome.getByRole('button', { name: 'Remove wallpaper', exact: true }),
    ).toBeEnabled();
    await expect(background('Photo')).toHaveAttribute('aria-pressed', 'true');
    await checkHome('photo');
    await background('Plain').click();
    await expect
      .poll(() =>
        chrome.evaluate(
          async () => (await window.drift.getState()).settings.homeBackground,
        ),
      )
      .toBe('plain');
    await background('Photo').click();
    await expect(background('Photo')).toHaveAttribute('aria-pressed', 'true');
    await chrome
      .getByRole('button', { name: 'Remove wallpaper', exact: true })
      .click();
    await expect(
      chrome.getByRole('button', { name: 'Remove wallpaper', exact: true }),
    ).toBeDisabled();
    await category('Advanced');
    await chrome
      .getByLabel('Custom CSS', { exact: true })
      .fill('.settings-page { letter-spacing:3px !important; }');
    await chrome
      .getByRole('button', { name: 'Apply CSS', exact: true })
      .click();
    await expect(chrome.locator('.settings-page')).toHaveCSS(
      'letter-spacing',
      '3px',
    );
    await category('Look and feel');
    await chrome
      .getByLabel('Sidebar position', { exact: true })
      .selectOption('right');
    await expect
      .poll(() =>
        chrome.evaluate(() =>
          window.drift.getState().then((x) => x.settings.sidebarPosition),
        ),
      )
      .toBe('right');
    await category('Search');
    await chrome
      .getByLabel('Search engine', { exact: true })
      .selectOption('brave');
    const before = await chrome.evaluate(() => window.drift.getState());
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
    await category('Advanced');
    await chrome
      .getByRole('button', { name: 'Export settings', exact: true })
      .click();
    await expect
      .poll(async () => {
        try {
          return JSON.parse(await readFile(file, 'utf8')).searchEngine;
        } catch {
          return '';
        }
      })
      .toBe('brave');
    const imported = {
      ...before.settings,
      theme: 'light',
      sidebarPosition: 'left',
      searchEngine: 'google',
      customCSS: '.settings-page { letter-spacing: 2px !important; }',
    };
    await writeFile(file, JSON.stringify(imported));
    await chrome
      .getByRole('button', { name: 'Import settings', exact: true })
      .click();
    await expect
      .poll(() =>
        chrome.evaluate(() =>
          window.drift.getState().then((x) => x.settings.theme),
        ),
      )
      .toBe('light');
    await expect(chrome.locator('.settings-page')).toHaveCSS(
      'letter-spacing',
      '2px',
    );
    await category('Keyboard shortcuts');
    await chrome
      .getByLabel('Shortcut open-command', { exact: true })
      .fill('Ctrl+K');
    await chrome
      .getByLabel('Shortcut open-command', { exact: true })
      .press('Tab');
    await expect
      .poll(() =>
        chrome.evaluate(() =>
          window.drift
            .getState()
            .then((x) => x.settings.shortcuts['open-command']),
        ),
      )
      .toBe('Ctrl+K');
    await chrome.evaluate(async () =>
      window.drift.tab({
        type: 'close',
        id: (await window.drift.getState()).activeTabId,
      }),
    );
    await app.evaluate(({ BrowserWindow }) => {
      const p = BrowserWindow.getAllWindows()[0].webContents;
      p.sendInputEvent({
        type: 'keyDown',
        keyCode: 'k',
        modifiers: ['control'],
      });
      p.sendInputEvent({ type: 'keyUp', keyCode: 'k', modifiers: ['control'] });
    });
    await expect(
      chrome.getByRole('combobox', { name: 'Web address' }),
    ).toBeFocused();
    await chrome.getByRole('combobox', { name: 'Web address' }).press('Escape');
    await app.close();
    app = await launch();
    chrome = await chromeWindow(app);
    expect(
      (await chrome.evaluate(() => window.drift.getState())).settings.shortcuts[
        'open-command'
      ],
    ).toBe('Ctrl+K');
    await chrome.screenshot({ path: 'test-results/phase5-settings.png' });
  } finally {
    await app.close();
  }
});
