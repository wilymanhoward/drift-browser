import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BrowserWindow, WebContents } from 'electron';
import { TabCard, type TabCardDetails } from '../src/main/tab-card';
import { MediaCard } from '../src/main/media-card';

const views = vi.hoisted(() => new Set<unknown>());
const updates = vi.hoisted(() => [] as string[]);
vi.mock('electron', () => ({
  WebContentsView: class {
    constructor() {
      views.add(this);
    }
    setBounds() {}
    setVisible() {}
    setBackgroundColor() {}
    webContents = {
      close: () => views.delete(this),
      isDestroyed: () => !views.has(this),
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      loadURL: async () => {},
      executeJavaScript: async (code: string) => {
        if (code.startsWith('window.update(')) updates.push(code);
        return code === 'window.next()' ? new Promise(() => {}) : 120;
      },
    };
  },
  nativeImage: {},
}));
const children = new Set<unknown>();
const win = {
  contentView: {
    addChildView: (v: unknown) => children.add(v),
    removeChildView: (v: unknown) => children.delete(v),
  },
  getContentSize: () => [900, 600],
  isDestroyed: () => false,
} as unknown as BrowserWindow;
const theme = () => ({ css: '', dark: true });
const anchor = { id: 'one', top: 0, edge: 40 };
const details = async () =>
  ({ id: 'one', url: 'https://example.org', lastActive: 0 }) as TabCardDetails;
function media(favicon: string | null = null) {
  const executeJavaScript = vi.fn(async () => ({ title: 'Test' }));
  const page = {
    isDestroyed: () => false,
    mainFrame: { framesInSubtree: [{ executeJavaScript }] },
  } as unknown as WebContents;
  const card = new MediaCard(win, theme, () => 'left', {
    tab: () => ({ title: 'Test', url: 'https://example.org', favicon }),
    page: () => page,
    toggle: vi.fn(),
  });
  return { card, executeJavaScript };
}
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  children.clear();
  views.clear();
  updates.length = 0;
});
it('reuses hover views during rapid switches and drops both when idle', async () => {
  const tab = new TabCard(win, '', theme, () => 'left');
  const { card } = media();
  await tab.show(anchor, details);
  await card.show(anchor);
  tab.hide();
  card.hide();
  await vi.advanceTimersByTimeAsync(500);
  await tab.show(anchor, details);
  await card.show(anchor);
  await vi.advanceTimersByTimeAsync(10000);
  expect(views.size).toBe(2);
  expect(children.size).toBe(2);
  tab.hide();
  card.hide();
  await vi.advanceTimersByTimeAsync(10000);
  expect(views.size).toBe(0);
  expect(children.size).toBe(0);
  await tab.show(anchor, details);
  await card.show(anchor);
  expect(views.size).toBe(2);
  tab.dispose();
  card.dispose();
  expect(views.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
it('leaves no media pollers running after switching tracks and hiding', async () => {
  const { card, executeJavaScript } = media();
  for (let i = 0; i < 12; i++) await card.show({ ...anchor, id: String(i) });
  card.hide();
  executeJavaScript.mockClear();
  await vi.advanceTimersByTimeAsync(10000);
  expect(executeJavaScript).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
it('only sends unchanged image bytes once during playback', async () => {
  const icon = 'data:image/png;base64,' + 'a'.repeat(12000);
  const { card } = media(icon);
  await card.show(anchor);
  await vi.advanceTimersByTimeAsync(5000);
  expect(updates).toHaveLength(11);
  expect(updates.filter((code) => code.includes(icon))).toHaveLength(1);
  card.dispose();
});
