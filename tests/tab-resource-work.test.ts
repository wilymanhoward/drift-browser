import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { TabManager } from '../src/main/tabs';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

vi.mock('electron', () => ({}));
afterEach(() => {
  vi.unstubAllGlobals();
});

function fixture() {
  const settings = { ...DEFAULT_SETTINGS, performanceTabLimit: 0 };
  const tabs = new TabManager({} as Electron.BrowserWindow, vi.fn(), vi.fn(), {
    settings: () => settings,
    track: () => vi.fn(),
    icons: { get: () => null },
  } as unknown as ConstructorParameters<typeof TabManager>[3]);
  const getSystemMemoryInfo = vi.fn(() => ({ total: 100, free: 50 }));
  vi.stubGlobal(
    'process',
    Object.assign(Object.create(process), { getSystemMemoryInfo }),
  );
  const isDevToolsOpened = vi.fn(() => false);
  const fetch = vi.fn(
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  function add() {
    const url = 'https://example.org/';
    const page = Object.assign(new EventEmitter(), {
      session: { fetch },
      isDestroyed: () => false,
      isDevToolsOpened,
      getURL: () => url,
      setWindowOpenHandler: vi.fn(),
      close: vi.fn(),
    });
    const tab = {
      ...tabs['makeTab'](url, false),
      view: { webContents: page } as unknown as Electron.WebContentsView,
    };
    tab.state.loading = false;
    tabs['tabs'].push(tab);
    tabs['activeId'] = tab.state.id;
    tabs['wire'](tab, false);
    return { page, tab };
  }
  return { tabs, settings, getSystemMemoryInfo, isDevToolsOpened, add, fetch };
}

it('skips native calls under both limits and still enforces each tab budget', () => {
  const { tabs, settings, getSystemMemoryInfo, isDevToolsOpened, add } =
    fixture();
  try {
    const live = Array.from({ length: 12 }, add);
    const sleep = vi
      .spyOn(tabs as unknown as { sleep: () => void }, 'sleep')
      .mockImplementation(() => {});
    settings.visualMode = 'balance';
    tabs['limitAwake']();
    settings.visualMode = 'performance';
    tabs['limitAwake']();
    expect(getSystemMemoryInfo).not.toHaveBeenCalled();
    expect(isDevToolsOpened).not.toHaveBeenCalled();
    settings.performanceTabLimit = 4;
    tabs['limitAwake']();
    expect(sleep).toHaveBeenCalledTimes(7);
    expect(sleep).not.toHaveBeenCalledWith(live[11].tab);
    sleep.mockClear();
    settings.visualMode = 'balance';
    settings.maxAwakeTabs = 8;
    tabs['limitAwake']();
    expect(getSystemMemoryInfo).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    getSystemMemoryInfo.mockReturnValue({ total: 100, free: 10 });
    tabs['sleepInactive']();
    expect(getSystemMemoryInfo).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(3);
  } finally {
    tabs.dispose();
  }
});

it('shares identical pending favicon fetches and cancels changed candidates', () => {
  const { tabs, add, fetch } = fixture();
  const { tab, page } = add();
  try {
    const announce = (file: string) =>
      page.emit('page-favicon-updated', {}, [page.getURL() + file]);
    for (let i = 0; i < 20; i++) announce('one.ico');
    expect(fetch).toHaveBeenCalledTimes(1);
    announce('two.ico');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(false);
  } finally {
    tab.unwire?.();
    tabs.dispose();
  }
});
