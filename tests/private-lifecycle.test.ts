import { expect, it, vi } from 'vitest';
import { ipcMain } from 'electron';
import type { Session } from 'electron';
import { PrivacyController } from '../src/main/privacy';

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    app: { userAgentFallback: 'Chrome/130.0.0.0' },
    ipcMain: Object.assign(new EventEmitter(), { handle: vi.fn() }),
    webContents: {
      fromId: () => ({ getURL: () => 'https://example.com/' }),
    },
  };
});

async function openPrivate() {
  const session = {
    getUserAgent: () => 'Chrome/130.0.0.0',
    setUserAgent: vi.fn(),
    webRequest: {
      onBeforeRequest: vi.fn(),
      onBeforeSendHeaders: vi.fn(),
      onHeadersReceived: vi.fn(),
    },
    registerPreloadScript: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
  };
  const controller = new PrivacyController(
    session as unknown as Session,
    vi.fn(),
    true,
    vi.fn(),
    vi.fn(),
  );
  await controller.load();
  return { session, controller };
}

it('isolates frame cookie replies and releases closed private profiles', async () => {
  const channel = 'drift:frame-cookie';
  const before = ipcMain.listenerCount(channel);
  const first = await openPrivate();
  const other = await openPrivate();
  const cookie = (session: unknown, operation: string) => {
    const event = {
      sender: { session, id: 1 },
      senderFrame: { url: 'https://embed.test/' },
      returnValue: undefined,
    };
    ipcMain.emit(channel, event, operation, 'a=b');
    return event.returnValue;
  };
  expect(cookie(first.session, 'set')).toBe('a=b; Partitioned');
  expect(cookie(first.session, 'get')).toBe('a=b');
  expect(cookie(other.session, 'get')).toBe('');
  first.controller.dispose();
  expect(cookie(first.session, 'get')).toBeUndefined();
  expect(first.session.webRequest.onHeadersReceived).toHaveBeenLastCalledWith(
    null,
  );
  const callback = vi.fn();
  first.session.webRequest.onBeforeRequest.mock.lastCall![0]({}, callback);
  expect(callback).toHaveBeenCalledWith({ cancel: true });
  other.controller.dispose();
  expect(ipcMain.listenerCount(channel)).toBe(before);
});
