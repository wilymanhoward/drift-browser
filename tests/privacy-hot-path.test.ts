import { afterEach, expect, it, vi } from 'vitest';
import type { Session } from 'electron';
import {
  cleanTracking,
  loadFilters,
  PrivacyController,
} from '../src/main/privacy';

const { getURL, match } = vi.hoisted(() => ({
  getURL: vi.fn(() => 'https://one.test/'),
  match: vi.fn(() => ({ match: true })),
}));
vi.mock('electron', () => ({
  app: {
    getPath: () => 'profile',
    getAppPath: () => 'app',
    userAgentFallback: 'Chrome/130.0.0.0',
  },
  ipcMain: { on: vi.fn(), removeListener: vi.fn(), handle: vi.fn() },
  webContents: { fromId: () => ({ getURL }) },
}));
vi.mock('@ghostery/adblocker', async (importOriginal) => ({
  Request: (await importOriginal<typeof import('@ghostery/adblocker')>())
    .Request,
  FiltersEngine: {
    deserialize: () => ({ resources: { scriptlets: ['test'] }, match }),
  },
}));
vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(),
  stat: async () => ({ mtimeMs: 0 }),
  readFile: async () => JSON.stringify({ updatedAt: Date.now() }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});
async function fixture() {
  vi.useFakeTimers();
  await loadFilters();
  const webRequest = {
    onBeforeRequest: vi.fn(),
    onBeforeSendHeaders: vi.fn(),
    onHeadersReceived: vi.fn(),
  };
  const session = {
    webRequest,
    getUserAgent: () => 'Chrome/130.0.0.0',
    setUserAgent: vi.fn(),
    registerPreloadScript: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
  };
  const changed = vi.fn();
  const controller = new PrivacyController(
    session as unknown as Session,
    vi.fn(),
    true,
    changed,
    vi.fn(),
  );
  await controller.load();
  const invoke = (key: keyof typeof webRequest, details: object) => {
    const done = vi.fn();
    webRequest[key].mock.calls[0][0](
      {
        url: 'https://embed.test/file',
        webContentsId: 10,
        resourceType: 'script',
        ...details,
      },
      done,
    );
    return done.mock.calls[0][0];
  };
  return { controller, invoke, changed };
}
it('preserves filter request identity, referrer and worker defaults', async () => {
  const { controller, invoke } = await fixture();
  try {
    invoke('onBeforeRequest', { id: 42, referrer: 'https://one.test/' });
    expect(match).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: '42',
        tabId: 10,
        type: 'script',
        url: 'https://embed.test/file',
        isThirdParty: true,
        _originalRequestDetails: expect.objectContaining({ id: 42 }),
      }),
    );
    invoke('onBeforeRequest', {
      id: 43,
      webContentsId: undefined,
      referrer: 'https://embed.test/',
      resourceType: undefined,
    });
    expect(match).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: '43',
        tabId: 0,
        type: 'other',
        isFirstParty: true,
      }),
    );
  } finally {
    controller.dispose();
  }
});

it('counts blocked requests without broadcasting browser state', async () => {
  const { controller, invoke, changed } = await fixture();
  vi.useFakeTimers();
  try {
    changed.mockClear();
    invoke('onBeforeRequest', {});
    vi.advanceTimersByTime(1000);
    expect(controller.lifetimeBlocked).toBe(1);
    expect(changed).not.toHaveBeenCalled();
  } finally {
    controller.dispose();
    vi.useRealTimers();
  }
});

it('avoids native site lookups until an exception exists and preserves blocking and redirects', async () => {
  const { controller, invoke } = await fixture();
  try {
    expect(
      invoke('onBeforeRequest', {
        url: 'https://embed.test/?%75tm_source=x&utm_source=y&ok=1&gclid=a',
      }),
    ).toEqual({ redirectURL: 'https://embed.test/?ok=1' });
    expect(
      invoke('onBeforeRequest', { url: 'http://embed.test/file' }),
    ).toEqual({ redirectURL: 'https://embed.test/file' });
    for (let i = 0; i < 20; i++)
      expect(invoke('onBeforeRequest', {})).toEqual({ cancel: true });
    expect(getURL).not.toHaveBeenCalled();
    expect(match).toHaveBeenCalledTimes(20);
    expect(controller.lifetimeBlocked).toBe(20);
    controller.command(
      { type: 'site', enabled: false },
      10,
      'https://one.test/',
    );
    expect(invoke('onBeforeRequest', {})).toEqual({ cancel: false });
    expect(getURL).toHaveBeenCalledTimes(1);
    expect(match).toHaveBeenCalledTimes(20);
    expect(cleanTracking('https://site.test/path?query=x%20y#frag')).toBe(
      'https://site.test/path?query=x%20y#frag',
    );
  } finally {
    controller.dispose();
  }
});

it('uses one top-page snapshot for each cookie operation without sharing jars across navigation', async () => {
  const { controller, invoke } = await fixture();
  try {
    const out = () =>
      invoke('onBeforeSendHeaders', {
        requestHeaders: { cOokIe: 'saved=1; other=2' },
      });
    expect(
      invoke('onHeadersReceived', {
        responseHeaders: { 'SeT-Cookie': ['saved=1; Secure'] },
      }),
    ).toEqual({
      responseHeaders: { 'SeT-Cookie': ['saved=1; Secure; Partitioned'] },
    });
    expect(getURL).toHaveBeenCalledTimes(1);
    expect(out()).toEqual({ requestHeaders: { cOokIe: 'saved=1' } });
    expect(getURL).toHaveBeenCalledTimes(2);
    getURL.mockReturnValueOnce('https://two.test/');
    expect(out()).toEqual({ requestHeaders: {} });
    getURL.mockReturnValueOnce('https://embed.test/');
    expect(out()).toEqual({ requestHeaders: { cOokIe: 'saved=1; other=2' } });
    expect(getURL).toHaveBeenCalledTimes(4);
  } finally {
    controller.dispose();
  }
});
