import { it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContents } from 'electron';
import { PageTools, ZoomPreferences } from '../src/main/page-tools';

vi.mock('electron', () => ({}));
const view = (url: string) => {
  let factor = 1;
  return {
    webContents: Object.assign(new EventEmitter(), {
      getURL: () => url,
      isDestroyed: () => false,
      getZoomFactor: () => factor,
      setZoomFactor: (value: number) => {
        factor = value;
      },
    }),
  };
};

it('handles native wheel zoom on the hovered pane and detaches when moved', () => {
  const active = view('https://active.test');
  const hovered = view('https://hovered.test/article');
  const related = view('https://hovered.test/another');
  const win = {
    contentView: { children: [active, hovered, related] },
  } as unknown as BrowserWindow;
  const zoom = new ZoomPreferences();
  const changed = vi.fn();
  const tools = new PageTools(
    win,
    () => active.webContents as unknown as WebContents,
    vi.fn(),
    changed,
    zoom,
  );
  const page = hovered.webContents;
  const detach = tools.attach(page as unknown as WebContents);
  const wheel = (direction: 'in' | 'out') =>
    page.emit('zoom-changed', {}, direction);
  wheel('in');
  expect(page.getZoomFactor()).toBe(1.1);
  expect(related.webContents.getZoomFactor()).toBe(1.1);
  expect(active.webContents.getZoomFactor()).toBe(1);
  expect(zoom.values).toEqual({ 'https://hovered.test': 1.1 });
  wheel('out');
  expect(zoom.values).toEqual({});
  for (let i = 0; i < 25; i++) wheel('in');
  expect(page.getZoomFactor()).toBe(3);
  expect(changed).toHaveBeenCalledTimes(22);
  for (let i = 0; i < 30; i++) wheel('out');
  expect(page.getZoomFactor()).toBe(0.25);
  detach();
  wheel('in');
  expect(page.getZoomFactor()).toBe(0.25);
});
it('changes page zoom live, preserves overrides and releases them on reset', () => {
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
