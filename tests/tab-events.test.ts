import { EventEmitter } from 'node:events';
import { it, expect, vi } from 'vitest';
import { TabManager } from '../src/main/tabs';
import { sameTabList } from '../src/shared/browser';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import { readSnapshot } from '../src/main/tab-card';
vi.mock('electron', () => ({}));
vi.mock('../src/main/tab-card', () => ({
  readDescription: async () => 'description',
  readSnapshot: vi.fn(),
}));
const url = 'https://example.org/';
it('reuses only identical ordered tab snapshots, including optional fields', () => {
  const { tab } = fixture();
  const a = { ...tab.state },
    b = { ...a, id: 'second' };
  expect(sameTabList(undefined, [a])).toBe(false);
  expect(sameTabList([a, b], [{ ...a }, { ...b }])).toBe(true);
  expect(sameTabList([a, b], [b, a])).toBe(false);
  expect(sameTabList([{ ...a, groupId: 'one' }], [a])).toBe(false);
  expect(sameTabList([{ ...a, media: 'playing' }], [a])).toBe(false);
  expect(sameTabList([a], [{ ...a, favicon: 'new' }])).toBe(false);
});
function fixture() {
  const changed = vi.fn(),
    visited = vi.fn();
  const tabs = new TabManager({} as Electron.BrowserWindow, changed, visited, {
    settings: () => DEFAULT_SETTINGS,
    track: () => vi.fn(),
    icons: { get: () => null },
  } as unknown as ConstructorParameters<typeof TabManager>[3]);
  const page = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    setWindowOpenHandler: vi.fn(),
    getTitle: vi.fn(() => 'Initial'),
    isLoading: vi.fn(() => false),
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    isCurrentlyAudible: () => false,
    close: vi.fn(),
  });
  const tab = {
    ...tabs['makeTab'](url, false),
    view: { webContents: page } as unknown as Electron.WebContentsView,
  };
  tabs['tabs'].push(tab);
  tabs['activeId'] = tab.state.id;
  tabs['wire'](tab, false);
  return { changed, visited, tabs, page, tab };
}
it('skips unchanged title and load events while preserving real visits and failures', () => {
  const { tabs, page, tab, changed, visited } = fixture();
  try {
    page.emit('did-navigate', {}, url);
    for (let i = 0; i < 50; i++) {
      page.emit('page-title-updated');
      page.emit('did-stop-loading');
    }
    expect(changed).toHaveBeenCalledTimes(1);
    expect(visited).toHaveBeenCalledTimes(1);
    page.getTitle.mockReturnValue('Updated');
    page.emit('page-title-updated');
    expect(visited).toHaveBeenLastCalledWith(url, 'Updated', false);
    expect(changed).toHaveBeenCalledTimes(2);
    page.emit('did-navigate', {}, url);
    expect(visited).toHaveBeenLastCalledWith(url, 'Updated', true);
    expect(visited).toHaveBeenCalledTimes(3);
    page.emit('did-fail-load', {}, -2, 'error', url, true);
    expect(tab.state.error).toBeTruthy();
    expect(changed).toHaveBeenCalledTimes(4);
    page.emit('did-start-loading');
    expect(tab.state.error).toBeNull();
    expect(changed).toHaveBeenCalledTimes(5);
  } finally {
    tabs.dispose();
  }
});
it('shares overlapping hover captures but never reuses a capture after a reload', async () => {
  const { tabs, page, tab } = fixture();
  try {
    let resolveStale!: (value: string) => void;
    const stale = new Promise<string>((resolve) => {
      resolveStale = resolve;
    });
    vi.mocked(readSnapshot)
      .mockReturnValueOnce(stale)
      .mockResolvedValueOnce('fresh');
    const first = tabs['remember'](tab, true);
    const second = tabs['remember'](tab, true);
    expect(readSnapshot).toHaveBeenCalledTimes(1);
    page.emit('did-navigate', {}, url);
    const third = tabs['remember'](tab, true);
    resolveStale('stale');
    await Promise.all([first, second, third]);
    expect(readSnapshot).toHaveBeenCalledTimes(2);
    expect(tab.details?.snapshot).toBe('fresh');
  } finally {
    tabs.dispose();
  }
});
