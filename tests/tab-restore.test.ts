import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { TabManager, faviconData } from '../src/main/tabs';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import { NEW_TAB_URL } from '../src/shared/navigation';

vi.mock('electron', () => ({
  screen: { getCursorScreenPoint: vi.fn(() => ({ x: 500, y: 400 })) },
  WebContentsView: class {
    webContents = Object.assign(new EventEmitter(), {
      setAudioMuted: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      loadURL: vi.fn().mockResolvedValue(undefined),
      isDestroyed: () => false,
      close: vi.fn(),
      reload: vi.fn(),
      focus: vi.fn(),
      capturePage: vi.fn().mockRejectedValue(new Error('Not painted')),
    });
    setVisible = vi.fn();
    getVisible = () => false;
    setBackgroundColor = vi.fn();
    setBounds = vi.fn();
    getBounds = vi.fn();
    setBorderRadius = vi.fn();
  },
}));

function fixture(settings = { ...DEFAULT_SETTINGS }) {
  vi.stubGlobal(
    'process',
    Object.assign(Object.create(process), {
      getSystemMemoryInfo: () => ({ total: 100, free: 50 }),
    }),
  );
  const addChildView = vi.fn();
  const changed = vi.fn();
  const tabs = new TabManager(
    {
      contentView: { addChildView },
      webContents: { focus: vi.fn(), send: vi.fn() },
      getContentSize: () => [1000, 800],
      getContentBounds: () => ({ x: 0, y: 0, width: 1000, height: 800 }),
      isVisible: () => true,
      isMinimized: () => false,
      isDestroyed: () => false,
      isMaximized: () => false,
    } as unknown as Electron.BrowserWindow,
    changed,
    vi.fn(),
    {
      icons: { get: () => null },
      track: () => vi.fn(),
      settings: () => settings,
      findActive: () => false,
      closeFind: vi.fn(),
    } as unknown as ConstructorParameters<typeof TabManager>[3],
  );
  return { tabs, changed, addChildView, settings };
}

it('skips redundant native layout writes without unloading background pages', () => {
  const { tabs, settings } = fixture();
  try {
    const views = Array.from({ length: 12 }, () => tabs.create());
    for (const tab of views) {
      vi.mocked(tab.view.setVisible).mockClear();
      vi.mocked(tab.view.setBounds).mockClear();
    }
    for (let i = 0; i < 20; i++) tabs.layout();
    for (const tab of views) {
      expect(tab.state.unloaded).toBe(false);
      expect(tab.view.setVisible).not.toHaveBeenCalled();
      expect(tab.view.setBounds).not.toHaveBeenCalled();
      expect(tab.view.setBorderRadius).toHaveBeenCalledTimes(1);
      expect(tab.view.setBackgroundColor).toHaveBeenCalledTimes(1);
    }
    settings.sidebarPosition = 'right';
    tabs.layout();
    expect(views[11].view.setBounds).toHaveBeenCalledTimes(1);
    expect(views[0].view.setBounds).not.toHaveBeenCalled();
    tabs.select(views[0].state.id);
    expect(views[11].view.setVisible).toHaveBeenCalledWith(false);
    expect(views[0].view.setVisible).toHaveBeenCalledWith(true);
    expect(views[0].view.setBounds).toHaveBeenCalledTimes(1);
  } finally {
    tabs.dispose();
    vi.unstubAllGlobals();
  }
});

it('watches the cursor only for auto-hide, with a slow fallback while hidden', async () => {
  const { screen } = await import('electron');
  vi.useFakeTimers();
  const { tabs, settings } = fixture({
    ...DEFAULT_SETTINGS,
    visualMode: 'performance',
    toolbarLayout: 'sidebar',
  });
  try {
    tabs.create();
    vi.advanceTimersByTime(1000);
    expect(screen.getCursorScreenPoint).not.toHaveBeenCalled();
    settings.toolbarLayout = 'top';
    tabs.layout();
    vi.advanceTimersByTime(1000);
    expect(screen.getCursorScreenPoint).toHaveBeenCalledTimes(4);
    tabs.updateSidebar({ topbar: true });
    expect(tabs.state.topbarVisible).toBe(true);
    vi.advanceTimersByTime(480);
    expect(tabs.state.topbarVisible).toBe(false);
    settings.autoHideTopBar = false;
    tabs.layout();
    vi.advanceTimersByTime(1000);
    expect(screen.getCursorScreenPoint).toHaveBeenCalledTimes(12);
  } finally {
    tabs.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('restores groups atomically and allocates background views only on selection', () => {
  const { tabs, changed, addChildView } = fixture();
  try {
    tabs.restore({
      version: 1,
      sidebar: { pinned: false, width: 208 },
      activeTabId: '1',
      groups: [{ id: 'later', color: 'green', name: 'Later', collapsed: true }],
      tabs: Array.from({ length: 20 }, (_, i) => ({
        id: String(i),
        url: i === 0 ? 'https://sleeping.example/' : NEW_TAB_URL,
        title: 'New tab',
        muted: false,
        groupId: i === 19 ? 'later' : undefined,
      })),
    });
    expect(addChildView).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(tabs.state.groups[0]?.collapsed).toBe(true);
    tabs.close('0');
    expect(addChildView).toHaveBeenCalledTimes(1);
    tabs.select('19');
    expect(addChildView).toHaveBeenCalledTimes(2);
    expect(tabs.active.state).toMatchObject({ id: '19', unloaded: false });
    expect(tabs.state.groups[0]?.collapsed).toBe(false);
  } finally {
    tabs.dispose();
    vi.unstubAllGlobals();
  }
});

it('opens the new-tab command without a blank capture and coalesces hidden home refreshes', async () => {
  const { tabs } = fixture();
  try {
    const first = tabs.create();
    await tabs.openOverlay('command', true);
    const second = tabs.active;
    expect(second.view.webContents.capturePage).not.toHaveBeenCalled();
    expect(second.view.setVisible).not.toHaveBeenCalledWith(true);
    tabs.closeOverlay();
    expect(second.view.setVisible).toHaveBeenCalledWith(true);
    tabs.refreshNewTabs();
    tabs.refreshNewTabs();
    expect(second.view.webContents.reload).toHaveBeenCalledTimes(2);
    expect(first.view.webContents.reload).not.toHaveBeenCalled();
    expect(first.state.unloaded).toBe(false);
    tabs.select(first.state.id);
    tabs.layout();
    expect(first.view.webContents.reload).toHaveBeenCalledTimes(1);
    await tabs.openOverlay('command');
    expect(first.view.webContents.capturePage).toHaveBeenCalledTimes(1);
  } finally {
    tabs.dispose();
    vi.unstubAllGlobals();
  }
});

it('attaches pages hidden and skips capturing the hidden Settings placeholder', async () => {
  const { tabs, addChildView } = fixture();
  try {
    tabs.create();
    tabs.openSettings();
    const settings = tabs.active;
    expect(
      vi.mocked(settings.view.setVisible).mock.invocationCallOrder[0],
    ).toBeLessThan(addChildView.mock.invocationCallOrder[1]);
    await tabs.openOverlay('menu');
    expect(settings.view.webContents.capturePage).not.toHaveBeenCalled();
  } finally {
    tabs.dispose();
    vi.unstubAllGlobals();
  }
});

it('cancels an obsolete favicon download without requesting fallbacks', async () => {
  const request = new AbortController();
  const fetch = vi.fn(
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const task = faviconData(
    {
      isDestroyed: () => false,
      session: { fetch } as unknown as Electron.Session,
    },
    ['https://example.com/icon.png'],
    'https://example.com/',
    request.signal,
  );
  request.abort();
  await expect(task).resolves.toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});
