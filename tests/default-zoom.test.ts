import { it, expect, vi } from 'vitest';
import type { BrowserWindow, WebContents } from 'electron';
import { PageTools, ZoomPreferences } from '../src/main/page-tools';

vi.mock('electron', () => ({}));
it('changes page zoom live, preserves overrides and releases them on reset', () => {
  const view = (url: string) => {
    let factor = 1;
    return {
      webContents: {
        getURL: () => url,
        isDestroyed: () => false,
        getZoomFactor: () => factor,
        setZoomFactor: (value: number) => {
          factor = value;
        },
      },
    };
  };
  const page = view('https://one.test/article');
  const second = view('https://two.test/');
  const internal = view('drift://newtab/');
  const win = {
    contentView: { children: [page, second, internal] },
  } as unknown as BrowserWindow;
  const zoom = new ZoomPreferences();
  const tools = new PageTools(
    win,
    () => page.webContents as unknown as WebContents,
    vi.fn(),
    vi.fn(),
    zoom,
  );
  tools.setDefaultZoom(125);
  expect(page.webContents.getZoomFactor()).toBe(1.25);
  tools.action('zoom-in');
  tools.setDefaultZoom(150);
  expect(page.webContents.getZoomFactor()).toBe(1.35);
  expect(second.webContents.getZoomFactor()).toBe(1.5);
  expect(internal.webContents.getZoomFactor()).toBe(1);
  tools.action('zoom-reset');
  expect(page.webContents.getZoomFactor()).toBe(1.5);
  expect(zoom.values).toEqual({});
  tools.setDefaultZoom(100);
  expect(page.webContents.getZoomFactor()).toBe(1);
});
