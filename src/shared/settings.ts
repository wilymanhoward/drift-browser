export const DEFAULT_SHORTCUTS: Record<string, string> = {
  'new-tab': 'Ctrl+T',
  'close-tab': 'Ctrl+W',
  'reopen-tab': 'Ctrl+Shift+T',
  'open-command': 'Ctrl+L',
  'next-tab': 'Ctrl+Tab',
  'previous-tab': 'Ctrl+Shift+Tab',
  'show-history': 'Ctrl+H',
  'show-bookmarks': 'Ctrl+Shift+B',
  'show-settings': 'Ctrl+,',
  'toggle-sidebar': 'Ctrl+S',
  compact: 'Ctrl+Alt+C',
  split: 'Ctrl+Shift+S',
  devtools: 'F12',
  'show-downloads': 'Ctrl+J',
  find: 'Ctrl+F',
  print: 'Ctrl+P',
  'zoom-in': 'Ctrl+=',
  'zoom-out': 'Ctrl+-',
  'zoom-reset': 'Ctrl+0',
  fullscreen: 'F11',
  ...Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [
      `workspace-${i + 1}`,
      `Ctrl+Alt+${i + 1}`,
    ]),
  ),
};
export interface Settings {
  theme: 'light' | 'dark' | 'black' | 'system';
  glassEffect: boolean;
  visualMode: 'performance' | 'balance' | 'appearance';
  performanceTabLimit: number;
  reduceGraphicsMemory: boolean;
  preferDedicatedGPU: boolean;
  accent: string;
  sidebarPosition: 'left' | 'right';
  collapsedWidth: number;
  expandedWidth: number;
  density: 'compact' | 'comfortable';
  radius: number;
  contentInset: boolean;
  contentShadow: boolean;
  homeBackground: 'horizon' | 'plain' | 'photo';
  wallpaper: string;
  customCSS: string;
  defaultZoom: number;
  downloadRetention: number | 'month';
  startup: 'restore' | 'new-tab';
  searchEngine: 'google' | 'duckduckgo' | 'brave' | 'startpage' | 'custom';
  customSearch: string;
  hoverExpand: boolean;
  lockCollapsed: boolean;
  toolbarLayout: 'sidebar' | 'top';
  autoHideTopBar: boolean;
  unloadMinutes: number;
  maxAwakeTabs: number;
  // Tabs sleep only when the computer is short on memory, never by timer.
  sleepOnlyWhenLowMemory: boolean;
  highlight: Highlight;
  shortcuts: Record<string, string>;
}
// Highlight palettes: the new tab greeting's gradient, and (its middle stop)
// the color for progress and switched-on controls. Deep tones for light
// themes, pale ones for dark, so each keeps its contrast.
export const HIGHLIGHTS = {
  ember: {
    label: 'Ember',
    light: ['#b45309', '#c2410c', '#be123c'],
    dark: ['#f7c873', '#f4a26b', '#ef7f6a'],
  },
  champagne: {
    label: 'Champagne',
    light: ['#8a6a2e', '#7a5a22', '#6b4f1d'],
    dark: ['#f3e3c3', '#e2c08d', '#cfa66a'],
  },
  glacier: {
    label: 'Glacier',
    light: ['#0369a1', '#0284c7', '#1d4ed8'],
    dark: ['#c7ecff', '#8fd3fe', '#5fb4f5'],
  },
  aurora: {
    label: 'Aurora',
    light: ['#0f766e', '#047857', '#15803d'],
    dark: ['#8ef0dc', '#6fd8b8', '#a8e89c'],
  },
  sunrise: {
    label: 'Sunrise',
    light: ['#c05621', '#c2410c', '#9f1239'],
    dark: ['#ffd9b0', '#ffbc9a', '#f5a3a0'],
  },
} as const;
export type Highlight = keyof typeof HIGHLIGHTS;
// A fresh install starts with Drift's house look: dark, a fired clay
// accent and tighter corners.
export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  glassEffect: true,
  visualMode: 'balance',
  performanceTabLimit: 4,
  reduceGraphicsMemory: false,
  preferDedicatedGPU: true,
  accent: '#b65229',
  sidebarPosition: 'left',
  collapsedWidth: 40,
  expandedWidth: 208,
  density: 'comfortable',
  radius: 7,
  contentInset: false,
  contentShadow: true,
  homeBackground: 'horizon',
  wallpaper: '',
  customCSS: '',
  defaultZoom: 100,
  downloadRetention: 7,
  startup: 'restore',
  searchEngine: 'google',
  customSearch: 'https://www.google.com/search?q={query}',
  hoverExpand: true,
  lockCollapsed: true,
  toolbarLayout: 'top',
  autoHideTopBar: true,
  unloadMinutes: 15,
  maxAwakeTabs: 20,
  sleepOnlyWhenLowMemory: true,
  highlight: 'ember',
  shortcuts: DEFAULT_SHORTCUTS,
};
export const PAGE_ZOOM_LEVELS = [
  50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300,
];
export const APPEARANCE_DEFAULTS = {
  theme: DEFAULT_SETTINGS.theme,
  accent: DEFAULT_SETTINGS.accent,
  highlight: DEFAULT_SETTINGS.highlight,
  density: DEFAULT_SETTINGS.density,
  glassEffect: DEFAULT_SETTINGS.glassEffect,
  radius: DEFAULT_SETTINGS.radius,
  contentInset: DEFAULT_SETTINGS.contentInset,
  contentShadow: DEFAULT_SETTINGS.contentShadow,
};
// Apply the historical indigo migration only to profiles predating palettes.
const LEGACY_ACCENTS = ['#466a55', '#007aff'];
const LEGACY_TARGET = '#5856d6';
export function parseSettings(value: unknown): Settings {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid settings');
  const v = {
    ...(value as Settings),
    downloadRetention:
      (value as Settings).downloadRetention === undefined
        ? DEFAULT_SETTINGS.downloadRetention
        : (value as Settings).downloadRetention,
    homeBackground:
      (value as Settings).homeBackground === undefined
        ? (value as Settings).wallpaper
          ? 'photo'
          : 'horizon'
        : (value as Settings).homeBackground,
    visualMode:
      (value as Settings).visualMode === undefined
        ? DEFAULT_SETTINGS.visualMode
        : (value as Settings).visualMode,
    performanceTabLimit:
      (value as Settings).performanceTabLimit === undefined
        ? DEFAULT_SETTINGS.performanceTabLimit
        : (value as Settings).performanceTabLimit,
    reduceGraphicsMemory:
      (value as Settings).reduceGraphicsMemory === undefined
        ? DEFAULT_SETTINGS.reduceGraphicsMemory
        : (value as Settings).reduceGraphicsMemory,
    preferDedicatedGPU:
      (value as Settings).preferDedicatedGPU === undefined
        ? DEFAULT_SETTINGS.preferDedicatedGPU
        : (value as Settings).preferDedicatedGPU,
    defaultZoom:
      (value as Settings).defaultZoom === undefined
        ? DEFAULT_SETTINGS.defaultZoom
        : (value as Settings).defaultZoom,
    accent:
      (value as Settings).highlight === undefined &&
      LEGACY_ACCENTS.includes((value as Settings).accent)
        ? LEGACY_TARGET
        : (value as Settings).accent,
    glassEffect:
      (value as Settings).glassEffect === undefined
        ? DEFAULT_SETTINGS.glassEffect
        : (value as Settings).glassEffect,
    toolbarLayout:
      (value as Settings).toolbarLayout === undefined
        ? DEFAULT_SETTINGS.toolbarLayout
        : (value as Settings).toolbarLayout,
    autoHideTopBar:
      (value as Settings).autoHideTopBar === undefined
        ? DEFAULT_SETTINGS.autoHideTopBar
        : (value as Settings).autoHideTopBar,
    lockCollapsed:
      (value as Settings).lockCollapsed === undefined
        ? DEFAULT_SETTINGS.lockCollapsed
        : (value as Settings).lockCollapsed,
    maxAwakeTabs:
      (value as Settings).maxAwakeTabs === undefined
        ? DEFAULT_SETTINGS.maxAwakeTabs
        : (value as Settings).maxAwakeTabs,
    sleepOnlyWhenLowMemory:
      (value as Settings).sleepOnlyWhenLowMemory === undefined
        ? DEFAULT_SETTINGS.sleepOnlyWhenLowMemory
        : (value as Settings).sleepOnlyWhenLowMemory,
    // Settings saved before palettes were offered keep Ember.
    highlight:
      (value as Settings).highlight === undefined
        ? DEFAULT_SETTINGS.highlight
        : (value as Settings).highlight,
  };
  if (
    Object.keys(v).some((key) => !Object.hasOwn(DEFAULT_SETTINGS, key)) ||
    !['light', 'dark', 'black', 'system'].includes(v.theme) ||
    typeof v.glassEffect !== 'boolean' ||
    !['performance', 'balance', 'appearance'].includes(v.visualMode) ||
    !PAGE_ZOOM_LEVELS.includes(v.defaultZoom) ||
    (v.downloadRetention !== 'month' &&
      (!Number.isInteger(v.downloadRetention) ||
        v.downloadRetention < 0 ||
        v.downloadRetention > 3650)) ||
    !Number.isInteger(v.performanceTabLimit) ||
    typeof v.reduceGraphicsMemory !== 'boolean' ||
    typeof v.preferDedicatedGPU !== 'boolean' ||
    v.performanceTabLimit < 0 ||
    v.performanceTabLimit > 50 ||
    !/^#[\da-f]{6}$/i.test(v.accent) ||
    !['left', 'right'].includes(v.sidebarPosition) ||
    !Number.isInteger(v.collapsedWidth) ||
    v.collapsedWidth < 40 ||
    v.collapsedWidth > 80 ||
    !Number.isInteger(v.expandedWidth) ||
    v.expandedWidth < 208 ||
    v.expandedWidth > 360 ||
    !['compact', 'comfortable'].includes(v.density) ||
    !Number.isInteger(v.radius) ||
    v.radius < 0 ||
    v.radius > 20 ||
    typeof v.contentInset !== 'boolean' ||
    typeof v.contentShadow !== 'boolean' ||
    !['horizon', 'plain', 'photo'].includes(v.homeBackground) ||
    typeof v.wallpaper !== 'string' ||
    v.wallpaper.length > 4500000 ||
    (v.wallpaper !== '' &&
      !/^data:image\/(png|jpeg|webp);base64,[a-z\d+/=]+$/i.test(v.wallpaper)) ||
    typeof v.customCSS !== 'string' ||
    v.customCSS.length > 50000 ||
    !['restore', 'new-tab'].includes(v.startup) ||
    !['google', 'duckduckgo', 'brave', 'startpage', 'custom'].includes(
      v.searchEngine,
    ) ||
    typeof v.customSearch !== 'string' ||
    v.customSearch.length > 2048 ||
    !v.customSearch.includes('{query}') ||
    !/^https:\/\//.test(v.customSearch) ||
    typeof v.hoverExpand !== 'boolean' ||
    typeof v.lockCollapsed !== 'boolean' ||
    !['sidebar', 'top'].includes(v.toolbarLayout) ||
    typeof v.autoHideTopBar !== 'boolean' ||
    !Number.isInteger(v.unloadMinutes) ||
    v.unloadMinutes < 1 ||
    v.unloadMinutes > 1440 ||
    !Number.isInteger(v.maxAwakeTabs) ||
    v.maxAwakeTabs < 1 ||
    v.maxAwakeTabs > 50 ||
    typeof v.sleepOnlyWhenLowMemory !== 'boolean' ||
    !Object.hasOwn(HIGHLIGHTS, v.highlight) ||
    !v.shortcuts ||
    typeof v.shortcuts !== 'object'
  )
    throw new Error('Invalid settings values');
  new URL(v.customSearch.replace('{query}', 'test'));
  const bindings = new Set<string>();
  const shortcuts: Record<string, string> = {};
  for (const key of Object.keys(DEFAULT_SHORTCUTS)) {
    const binding = v.shortcuts[key];
    if (
      typeof binding !== 'string' ||
      !/^(?:(?:Ctrl|Alt|Shift)\+)*(?:[A-Za-z0-9,=-]|Tab|F(?:[1-9]|1[0-2]))$/.test(
        binding,
      ) ||
      bindings.has(binding.toLowerCase())
    )
      throw new Error('Shortcuts must be valid and unique');
    const parts = binding.split('+');
    const keyName = parts.pop()!;
    if (new Set(parts).size !== parts.length)
      throw new Error('Duplicate shortcut modifier');
    const canonical = [
      ...['Ctrl', 'Alt', 'Shift'].filter((part) => parts.includes(part)),
      keyName,
    ].join('+');
    if (bindings.has(canonical.toLowerCase()))
      throw new Error('Shortcuts must be unique');
    bindings.add(canonical.toLowerCase());
    shortcuts[key] = canonical;
  }
  if (
    Object.keys(v.shortcuts).some(
      (key) => !Object.hasOwn(DEFAULT_SHORTCUTS, key),
    )
  )
    throw new Error('Unknown shortcut');
  if (!v.wallpaper && v.homeBackground === 'photo')
    v.homeBackground = 'horizon';
  return { ...structuredClone(v), shortcuts };
}
// The key a binding names. Shift and AltGr change input.key ("Shift+1" types
// "!"), so digits and punctuation come from the physical key instead; letters
// keep the layout's own character.
export function shortcutKey(input: { key: string; code?: string }): string {
  if (/^[a-z]$/i.test(input.key)) return input.key.toUpperCase();
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(input.code ?? '');
  if (digit) return digit[1];
  const symbol = (
    { Comma: ',', Equal: '=', Minus: '-', NumpadSubtract: '-' } as Record<
      string,
      string
    >
  )[input.code ?? ''];
  if (symbol) return symbol;
  return input.key.length === 1 ? input.key.toUpperCase() : input.key;
}
export function shortcutAction(
  input: {
    key: string;
    code?: string;
    control: boolean;
    meta: boolean;
    alt: boolean;
    shift: boolean;
  },
  shortcuts: Settings['shortcuts'],
) {
  const ctrl = input.control || input.meta;
  const key = shortcutKey(input);
  const chord = [
    ctrl ? 'Ctrl' : '',
    input.alt ? 'Alt' : '',
    input.shift ? 'Shift' : '',
    key,
  ]
    .filter(Boolean)
    .join('+')
    .toLowerCase();
  const exact = Object.entries(shortcuts).find(
    ([, value]) => value.toLowerCase() === chord,
  );
  if (exact) return exact[0];
  // A literal + usually needs Shift. Respect explicit bindings and remaps first.
  if (!ctrl || input.alt) return;
  if (
    (input.key === '+' || input.code === 'NumpadAdd' || key === '=') &&
    shortcuts['zoom-in'] === DEFAULT_SHORTCUTS['zoom-in']
  )
    return 'zoom-in';
  if (
    (input.key === '-' || key === '-') &&
    shortcuts['zoom-out'] === DEFAULT_SHORTCUTS['zoom-out']
  )
    return 'zoom-out';
}
export function searchTemplate(settings: Settings): string {
  return {
    google: 'https://www.google.com/search?q={query}',
    duckduckgo: 'https://duckduckgo.com/?q={query}',
    brave: 'https://search.brave.com/search?q={query}',
    startpage: 'https://www.startpage.com/sp/search?query={query}',
    custom: settings.customSearch,
  }[settings.searchEngine];
}
// The same curve is used by CSS and Electron's integer DIP view bounds.
export function cornerRadius(radius: number) {
  return Math.round(radius * 1.5);
}

// nativeGlass: the window itself is translucent (Windows acrylic / macOS vibrancy),
// so the chrome only tints it instead of painting a fallback backdrop.
export function themeCSS(
  settings: Settings,
  dark: boolean,
  nativeGlass = false,
): string {
  const channels = settings.accent
    .slice(1)
    .match(/../g)!
    .map((x) => {
      const c = parseInt(x, 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
  const luminance =
    channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  // Pick the higher contrast of the two possible foreground colors.
  const foreground =
    (luminance + 0.05) / 0.05 > 1.05 / (luminance + 0.05)
      ? '#000000'
      : '#ffffff';
  // Black: #000 chrome, always dark. With glass on it keeps frosted controls
  // and native acrylic, but under a near-opaque black layer and without the
  // accent wash, so it reads as black with only a hint of depth.
  const black = settings.theme === 'black';
  if (black) dark = true;
  const glass = settings.glassEffect && settings.visualMode !== 'performance';
  const rich = glass && settings.visualMode === 'appearance';
  const pick = (light: string, darkValue: string) => (dark ? darkValue : light);
  const ramp = HIGHLIGHTS[settings.highlight][dark ? 'dark' : 'light'];
  // With glass off every translucent token falls back to an opaque one.
  const tone = (light: string, darkValue: string, solid: string) =>
    glass ? pick(light, darkValue) : solid;
  const base = pick('#eeeee9', '#101011');
  // Balance uses a single tint over native glass. Only Appearance paints the washes.
  const opacity = dark ? (rich ? 'b3' : 'df') : rich ? '88' : 'bf';
  const layer = nativeGlass ? `${base}${opacity}` : base;
  const photo = settings.homeBackground === 'photo' && !!settings.wallpaper;
  // Balance's native glass needs a uniform translucent fill. Paint it as
  // a background color rather than rasterizing an equal-stop gradient.
  const tint = glass && nativeGlass && !rich && !photo;
  const wallpaper = photo
    ? `url("${settings.wallpaper}")`
    : rich
      ? `radial-gradient(110% 80% at 0% 0%,color-mix(in srgb,${settings.accent} ${dark ? 14 : 12}%,transparent),transparent 65%),radial-gradient(90% 70% at 100% 100%,color-mix(in srgb,${pick('#ffb38a 30%', '#ff8a65 12%')},transparent),transparent 60%),linear-gradient(${layer},${layer})`
      : 'none';
  const tokens: Record<string, string> = {
    'color-scheme': dark ? 'dark' : 'light',
    '--chrome-bg': base,
    '--backdrop': tint ? layer : glass && nativeGlass ? 'transparent' : base,
    '--wallpaper-image': wallpaper,
    '--ambient':
      rich && !black
        ? `radial-gradient(ellipse 68% 82% at 12% 12%,color-mix(in srgb,${ramp[0]} ${dark ? 17 : 24}%,transparent),transparent 82%),radial-gradient(ellipse 65% 90% at 92% 78%,color-mix(in srgb,${ramp[2]} ${dark ? 16 : 19}%,transparent),transparent 78%),radial-gradient(ellipse 50% 90% at 25% 100%,color-mix(in srgb,${settings.accent} 25%,transparent),transparent)`
        : 'none',
    '--glass': tone('#ffffff8c', '#ffffff14', pick('#e4e4df', '#222225')),
    '--glass-strong': tone(
      '#ffffffd9',
      '#ffffff24',
      pick('#ffffff', '#303033'),
    ),
    '--glass-edge': tone('#ffffffb3', '#ffffff1f', pick('#d7d8d2', '#353538')),
    '--glass-blur': rich ? '24px' : glass ? '10px' : '0px',
    '--frost': glass
      ? `blur(var(--glass-blur)) saturate(${rich ? 175 : 125}%)`
      : 'none',
    '--sheen': glass
      ? `linear-gradient(154deg,${pick(rich ? '#ffffffb0' : '#ffffff65', rich ? '#ffffff24' : '#ffffff10')},transparent 52%,${rich ? '#ffffff0d' : 'transparent'})`
      : 'none',
    '--rim': glass
      ? `inset 0 1px 0 ${pick('#ffffffcc', rich ? '#ffffff45' : '#ffffff22')},inset 0 -1px 0 #00000012`
      : 'inset 0 0 0 1px var(--hairline)',
    '--hairline': pick('#0000001a', '#ffffff17'),
    '--surface': pick('#ffffff', '#141416'),
    '--panel': tone('#fafaf7e0', '#1a1a1ce6', pick('#fafaf7', '#1a1a1c')),
    '--input-bg': pick('#0000000d', '#ffffff12'),
    '--hover': pick('#0000000d', '#ffffff12'),
    '--selection': tone('#ffffffd9', '#ffffff24', pick('#ffffff', '#303033')),
    '--text': pick('#2d302f', '#ededeb'),
    '--muted': pick('#61635f', '#afb0ad'),
    '--border': pick('#d0d1cb', '#38383b'),
    '--error': pick('#d70015', '#ff6961'),
    '--shadow-sm': pick(
      '0 1px 2px #0000000f,0 2px 8px #241f170f',
      '0 1px 2px #0000004d,0 2px 8px #00000033',
    ),
    '--shadow-lg': pick(
      '0 1px 2px #0000000d,0 12px 40px #241f171f',
      '0 1px 2px #00000066,0 16px 48px #00000080',
    ),
    '--accent': settings.accent,
    '--accent-text': foreground,
    '--icon-accent': settings.accent,
    // The chosen highlight palette: progress and switched-on controls take its
    // middle color, as does the sun on the new tab page.
    '--highlight': ramp[1],
    '--greeting': `linear-gradient(100deg,${ramp[0]},${ramp[1]} 55%,${ramp[2]})`,
    '--radius': `${cornerRadius(settings.radius)}px`,
    '--popup-duration': settings.visualMode === 'performance' ? '0ms' : '140ms',
    '--control-size': settings.density === 'compact' ? '28px' : '32px',
    '--tab-height': settings.density === 'compact' ? '30px' : '34px',
  };
  if (black) {
    const veil = glass && nativeGlass ? '#000000d9' : '#000000';
    Object.assign(tokens, {
      '--chrome-bg': veil,
      '--backdrop': tint
        ? veil
        : glass && nativeGlass
          ? 'transparent'
          : '#000000',
      '--wallpaper-image': photo
        ? wallpaper
        : rich && nativeGlass
          ? `linear-gradient(${veil},${veil})`
          : 'none',
      // The address bar and button capsules sit on --glass: a soft grey so
      // they stand out from the black bar instead of vanishing into it.
      '--glass': glass ? '#ffffff21' : '#1f1f21',
      '--glass-strong': glass ? '#ffffff30' : '#2e2e31',
      '--glass-edge': glass ? '#ffffff26' : '#ffffff24',
      '--hairline': '#ffffff1a',
      '--surface': '#000000',
      '--home-search-bg': '#191919',
      '--panel': glass ? '#000000c7' : '#000000',
      '--input-bg': '#ffffff14',
      '--hover': '#ffffff14',
      '--selection': glass ? '#ffffff26' : '#262628',
      '--border': '#2c2c2e',
      '--shadow-sm': 'none',
      '--shadow-lg': '0 0 0 0.5px #ffffff1f',
    });
  }
  return `:root{${Object.entries(tokens)
    .map(([key, value]) => `${key}:${value}`)
    .join(';')}}`;
}
