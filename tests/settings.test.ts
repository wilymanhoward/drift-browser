import { expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  parseSettings,
  searchTemplate,
  shortcutKey,
  shortcutAction,
  themeCSS,
} from '../src/shared/settings';
it('supports plus, minus and keypad zoom while respecting custom shortcuts', () => {
  const plus = {
    key: '+',
    code: 'Equal',
    shift: true,
    control: true,
    alt: false,
    meta: false,
  };
  const shortcuts = DEFAULT_SETTINGS.shortcuts;
  expect(shortcutAction(plus, shortcuts)).toBe('zoom-in');
  expect(
    shortcutAction({ ...plus, code: 'NumpadAdd', shift: false }, shortcuts),
  ).toBe('zoom-in');
  expect(
    shortcutAction(
      { ...plus, key: '-', code: 'NumpadSubtract', shift: false },
      shortcuts,
    ),
  ).toBe('zoom-out');
  expect(shortcutAction({ ...plus, alt: true }, shortcuts)).toBeUndefined();
  expect(
    shortcutAction({ ...plus, control: false }, shortcuts),
  ).toBeUndefined();
  expect(
    shortcutAction(plus, { ...shortcuts, 'zoom-in': 'Ctrl+I' }),
  ).toBeUndefined();
  expect(shortcutAction(plus, { ...shortcuts, find: 'Ctrl+Shift+=' })).toBe(
    'find',
  );
});
it('requires an explicit preference for software graphics', () => {
  const legacy: Partial<typeof DEFAULT_SETTINGS> = { ...DEFAULT_SETTINGS };
  delete legacy.reduceGraphicsMemory;
  delete legacy.preferDedicatedGPU;
  expect(parseSettings(legacy).preferDedicatedGPU).toBe(true);
  expect(
    parseSettings({ ...legacy, preferDedicatedGPU: false }).preferDedicatedGPU,
  ).toBe(false);
  expect(() =>
    parseSettings({ ...legacy, preferDedicatedGPU: 'yes' }),
  ).toThrow();
  expect(parseSettings(legacy).reduceGraphicsMemory).toBe(false);
  expect(
    parseSettings({ ...legacy, reduceGraphicsMemory: true })
      .reduceGraphicsMemory,
  ).toBe(true);
  expect(() =>
    parseSettings({ ...legacy, reduceGraphicsMemory: 'true' }),
  ).toThrow();
});
it('keeps Dark near black across visual modes and preserves pure Black', () => {
  for (const visualMode of ['performance', 'balance', 'appearance'] as const) {
    const settings = { ...DEFAULT_SETTINGS, visualMode };
    for (const nativeGlass of [true, false]) {
      const dark = themeCSS(settings, true, nativeGlass);
      expect(dark).toContain('--chrome-bg:#101011');
      expect(dark).toContain('--surface:#141416');
      const black = themeCSS(
        { ...settings, theme: 'black' },
        true,
        nativeGlass,
      );
      expect(black).toContain('--surface:#000000');
      expect(black).toContain('--home-search-bg:#191919');
      expect(dark).not.toContain('--home-search-bg');
      expect(
        themeCSS({ ...settings, theme: 'system' }, false, nativeGlass),
      ).toContain('--surface:#ffffff');
    }
  }
});
it('uses the same Balance glass tint as a color and preserves photo transparency', () => {
  for (const [theme, dark, tint] of [
    ['dark', true, '#101011df'],
    ['light', false, '#eeeee9bf'],
    ['black', true, '#000000d9'],
  ] as const) {
    const settings = { ...DEFAULT_SETTINGS, theme };
    const css = themeCSS(settings, dark, true);
    expect(css).toContain('--backdrop:' + tint);
    expect(css).toContain('--wallpaper-image:none');
    const photo = themeCSS(
      {
        ...settings,
        homeBackground: 'photo',
        wallpaper: 'data:image/png;base64,AA==',
      },
      dark,
      true,
    );
    expect(photo).toContain('--backdrop:transparent');
    expect(photo).toContain(
      '--wallpaper-image:url("data:image/png;base64,AA==")',
    );
  }
});
it('keeps legacy wallpapers and hides stored photos in Plain mode', () => {
  const old: Partial<typeof DEFAULT_SETTINGS> = { ...DEFAULT_SETTINGS };
  delete old.homeBackground;
  expect(parseSettings(old).homeBackground).toBe('horizon');
  old.wallpaper = 'data:image/png;base64,AAAA';
  expect(parseSettings(old).homeBackground).toBe('photo');
  const plain = parseSettings({ ...old, homeBackground: 'plain' });
  expect(plain.wallpaper).toBe(old.wallpaper);
  expect(themeCSS(plain, true)).not.toContain(old.wallpaper);
  expect(() => parseSettings({ ...old, homeBackground: 'unknown' })).toThrow();
});
it('validates preferences, search templates, and unique normalized shortcuts', () => {
  expect(parseSettings(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
  const legacy = { ...DEFAULT_SETTINGS } as Partial<typeof DEFAULT_SETTINGS>;
  delete legacy.glassEffect;
  expect(parseSettings(legacy).glassEffect).toBe(true);
  delete legacy.lockCollapsed;
  expect(parseSettings(legacy).lockCollapsed).toBe(
    DEFAULT_SETTINGS.lockCollapsed,
  );
  delete legacy.autoHideTopBar;
  expect(parseSettings(legacy).autoHideTopBar).toBe(true);
  delete legacy.toolbarLayout;
  expect(parseSettings(legacy).toolbarLayout).toBe(
    DEFAULT_SETTINGS.toolbarLayout,
  );
  expect(() =>
    parseSettings({ ...DEFAULT_SETTINGS, toolbarLayout: 'bottom' as 'top' }),
  ).toThrow();
  delete legacy.maxAwakeTabs;
  expect(parseSettings(legacy).maxAwakeTabs).toBe(20);
  delete legacy.sleepOnlyWhenLowMemory;
  expect(parseSettings(legacy).sleepOnlyWhenLowMemory).toBe(true);
  expect(() =>
    parseSettings({ ...DEFAULT_SETTINGS, sleepOnlyWhenLowMemory: 'yes' }),
  ).toThrow();
  expect(() =>
    parseSettings({ ...DEFAULT_SETTINGS, maxAwakeTabs: 0 }),
  ).toThrow();
  expect(() =>
    parseSettings({ ...DEFAULT_SETTINGS, glassEffect: 'yes' }),
  ).toThrow();
  expect(
    searchTemplate({ ...DEFAULT_SETTINGS, searchEngine: 'brave' }),
  ).toContain('search.brave.com');
  for (const accent of ['#466a55', '#007aff']) {
    expect(parseSettings({ ...DEFAULT_SETTINGS, accent }).accent).toBe(accent);
    expect(
      parseSettings({ ...DEFAULT_SETTINGS, highlight: undefined, accent })
        .accent,
    ).toBe('#5856d6');
  }
  expect(themeCSS({ ...DEFAULT_SETTINGS, accent: '#808080' }, true)).toContain(
    '--accent-text:#000000',
  );
  expect(themeCSS(DEFAULT_SETTINGS, false)).toContain('--accent-text:#ffffff');
  expect(themeCSS(DEFAULT_SETTINGS, true)).toContain('--text:#ededeb');
  const black = themeCSS(
    { ...DEFAULT_SETTINGS, theme: 'black', glassEffect: false },
    false,
    true,
  );
  expect(black).toContain('--glass:#1f1f21');
  for (const token of ['--chrome-bg', '--backdrop', '--panel'])
    expect(black).toContain(`${token}:#000000`);
  expect(black).toContain('--wallpaper-image:none');
  const blackGlass = themeCSS(
    { ...DEFAULT_SETTINGS, theme: 'black' },
    false,
    true,
  );
  expect(blackGlass).toContain('--chrome-bg:#000000d9');
  expect(blackGlass).toContain('--glass-blur:10px');
  expect(black).toContain('color-scheme:dark');
  expect(parseSettings({ ...DEFAULT_SETTINGS, theme: 'black' }).theme).toBe(
    'black',
  );
  expect(themeCSS({ ...DEFAULT_SETTINGS, accent: '#999999' }, false)).toContain(
    '--accent-text:#000000',
  );
  expect(() =>
    parseSettings({ ...DEFAULT_SETTINGS, accent: 'red; background:url(x)' }),
  ).toThrow();
  expect(() =>
    parseSettings({ ...DEFAULT_SETTINGS, collapsedWidth: 999 }),
  ).toThrow();
  expect(() =>
    parseSettings({
      ...DEFAULT_SETTINGS,
      shortcuts: { ...DEFAULT_SETTINGS.shortcuts, 'close-tab': 'Shift+Ctrl+T' },
    }),
  ).toThrow();
  expect(() =>
    parseSettings({
      ...DEFAULT_SETTINGS,
      wallpaper: 'https://example.com/tracker.png',
    }),
  ).toThrow();
});
it('names shortcut keys by the physical key when Shift changes the character', () => {
  expect(shortcutKey({ key: '!', code: 'Digit1' })).toBe('1');
  expect(shortcutKey({ key: '+', code: 'Equal' })).toBe('=');
  expect(shortcutKey({ key: '_', code: 'Minus' })).toBe('-');
  expect(shortcutKey({ key: '<', code: 'Comma' })).toBe(',');
  expect(shortcutKey({ key: 't', code: 'KeyT' })).toBe('T');
  // Letters follow the keyboard layout, not the physical position.
  expect(shortcutKey({ key: 'a', code: 'KeyQ' })).toBe('A');
  expect(shortcutKey({ key: 'Tab', code: 'Tab' })).toBe('Tab');
  expect(shortcutKey({ key: 'F12', code: 'F12' })).toBe('F12');
});

it('offers highlight palettes, with Ember for settings saved before them', () => {
  const old: Partial<typeof DEFAULT_SETTINGS> = { ...DEFAULT_SETTINGS };
  delete old.highlight;
  expect(parseSettings(old).highlight).toBe('ember');
  expect(
    parseSettings({ ...DEFAULT_SETTINGS, highlight: 'glacier' }).highlight,
  ).toBe('glacier');
  expect(() =>
    parseSettings({ ...DEFAULT_SETTINGS, highlight: 'neon' as 'ember' }),
  ).toThrow();
  const dark = themeCSS({ ...DEFAULT_SETTINGS, highlight: 'glacier' }, true);
  expect(dark).toContain('--highlight:#8fd3fe');
  expect(dark).toContain(
    '--greeting:linear-gradient(100deg,#c7ecff,#8fd3fe 55%,#5fb4f5)',
  );
  expect(
    themeCSS({ ...DEFAULT_SETTINGS, highlight: 'glacier' }, false),
  ).toContain('--highlight:#0284c7');
});

it('migrates visual settings and disables actual filter processing in Performance', () => {
  const old: Partial<typeof DEFAULT_SETTINGS> = {
    ...DEFAULT_SETTINGS,
    glassEffect: false,
  };
  delete old.visualMode;
  delete old.performanceTabLimit;
  expect(parseSettings(old)).toMatchObject({
    visualMode: 'balance',
    glassEffect: false,
    performanceTabLimit: 4,
  });
  for (const visualMode of ['performance', 'balance', 'appearance'] as const) {
    const settings = parseSettings({ ...DEFAULT_SETTINGS, visualMode });
    expect(themeCSS(settings, true, true).includes('radial-gradient')).toBe(
      visualMode === 'appearance',
    );
    expect(themeCSS(settings, true, true)).toContain(
      visualMode === 'performance'
        ? '--frost:none'
        : visualMode === 'balance'
          ? '--glass-blur:10px'
          : '--glass-blur:24px',
    );
  }
  for (const invalid of [
    { visualMode: 'bad' },
    { visualMode: null },
    { performanceTabLimit: -1 },
    { performanceTabLimit: 2.1 },
    { performanceTabLimit: 51 },
  ])
    expect(() => parseSettings({ ...DEFAULT_SETTINGS, ...invalid })).toThrow();
});

it('loads previous settings at 100% and accepts only supported default zoom levels', () => {
  expect(
    parseSettings({ ...DEFAULT_SETTINGS, defaultZoom: undefined }).defaultZoom,
  ).toBe(100);
  expect(
    parseSettings({ ...DEFAULT_SETTINGS, defaultZoom: 125 }).defaultZoom,
  ).toBe(125);
  for (const defaultZoom of [0, 98, 301, '150', null])
    expect(() => parseSettings({ ...DEFAULT_SETTINGS, defaultZoom })).toThrow();
});
