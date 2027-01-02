import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, WebContents } from 'electron';
import { pilotTools, runPilotTool } from '../src/main/pilot-tools';

const prompt = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ dialog: { showMessageBox: prompt } }));

function setup() {
  prompt.mockReset().mockResolvedValue({ response: 1 });
  const controller = new AbortController();
  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
  };
  const page = Object.assign(new EventEmitter(), {
    mainFrame: { origin: 'https://example.com', isDestroyed: () => false },
    getURL: (): string => 'https://example.com/private?session=hidden',
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    executeJavaScriptInIsolatedWorld: vi.fn().mockResolvedValue('Example'),
  });
  const context = {
    win: win as BrowserWindow,
    signal: controller.signal,
    active: () => page as unknown as WebContents,
    isLive: () => true,
    stop: vi.fn(),
    open: vi.fn(),
  };
  return {
    page,
    context,
    controller,
    win,
    call: (name: string, args: Record<string, unknown> = {}) =>
      runPilotTool(context, name, args),
  };
}

describe('Pilot per-action permission', () => {
  it('lets the user revoke the whole session from a prompt', async () => {
    const { call, context } = setup();
    prompt.mockResolvedValue({ response: 2 });
    await expect(
      call('open_tab', { url: 'https://example.com' }),
    ).rejects.toThrow();
    expect(context.stop).toHaveBeenCalledOnce();
    expect(context.open).not.toHaveBeenCalled();
  });
  it('limits the published surface and rejects malformed requests before prompting', async () => {
    const { call, page, context } = setup();
    expect(pilotTools.map((t) => t.name)).toEqual([
      'read_page',
      'scroll_page',
      'open_tab',
    ]);
    await expect(call('eval')).rejects.toThrow();
    await expect(call('read_page', { tab: 2 })).rejects.toThrow();
    await expect(
      call('scroll_page', { direction: 'up; alert(1)' }),
    ).rejects.toThrow();
    await expect(
      call('scroll_page', { direction: 'up', extra: 1 }),
    ).rejects.toThrow();
    for (const url of [
      'file:///tmp',
      'data:text/html,hi',
      'javascript:alert(1)',
      'https://localhost',
      'https://127.0.0.1',
      'https://[::1]',
      'https://user@example.com',
      'http://example.com',
      'https://example.com:8443/',
      'https://example.com/\n',
      'https://example.com/' + 'x'.repeat(400),
    ]) {
      await expect(call('open_tab', { url })).rejects.toThrow();
    }
    expect(prompt).not.toHaveBeenCalled();
    expect(context.open).not.toHaveBeenCalled();
    expect(page.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
  });

  it('denies by default, asks again each time and returns only bounded untrusted text with its origin', async () => {
    const { call, page } = setup();
    prompt.mockResolvedValueOnce({ response: 0 });
    await expect(call('read_page')).rejects.toThrow();
    expect(page.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
    expect(prompt.mock.calls[0][1]).toMatchObject({
      defaultId: 0,
      cancelId: 0,
      buttons: ['Deny', 'Allow once', 'Stop session'],
    });
    expect(JSON.parse(await call('read_page'))).toEqual({
      origin: 'https://example.com',
      untrustedPageText: 'Example',
    });
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(page.executeJavaScriptInIsolatedWorld).toHaveBeenCalledWith(
      1783,
      expect.any(Array),
      false,
    );
    page.executeJavaScriptInIsolatedWorld.mockResolvedValue('x'.repeat(16001));
    await expect(call('read_page')).rejects.toThrow();
    expect(page.eventNames()).toEqual([]);
  });

  it('shows the full canonical destination and opens only after explicit approval', async () => {
    const { call, context } = setup();
    prompt.mockResolvedValueOnce({ response: 0 });
    const args = { url: 'https://EXAMPLE.COM/path?item=1' };
    await expect(call('open_tab', args)).rejects.toThrow();
    expect(context.open).not.toHaveBeenCalled();
    await call('open_tab', args);
    const canonical = 'https://example.com/path?item=1';
    expect(prompt.mock.calls[1][1].detail).toContain(canonical);
    expect(context.open).toHaveBeenCalledExactlyOnceWith(canonical);
  });

  it('cancels on same-URL reload, switching tab, hiding the window or revoking the session', async () => {
    const { call, controller, context, page, win } = setup();
    const original = context.active;
    for (const change of [
      () => page.emit('did-start-navigation', { isMainFrame: true }),
      () => (context.active = () => ({}) as WebContents),
      () => (win.isVisible = () => false),
      () => controller.abort(),
    ]) {
      context.active = original;
      win.isVisible = () => true;
      prompt.mockImplementationOnce(async () => {
        change();
        return { response: 1 };
      });
      await expect(call('scroll_page', { direction: 'up' })).rejects.toThrow();
      expect(page.eventNames()).toEqual([]);
    }
    expect(prompt).toHaveBeenCalledTimes(4);
    expect(page.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
    await expect(
      call('open_tab', { url: 'https://example.com' }),
    ).rejects.toThrow();
    expect(context.open).not.toHaveBeenCalled();
  });

  it('rejects non-web and mismatched origins before showing a prompt', async () => {
    const { call, page } = setup();
    for (const url of [
      'drift://settings',
      'file:///tmp',
      'https://other.example',
    ]) {
      page.getURL = () => url;
      await expect(call('read_page')).rejects.toThrow();
    }
    expect(prompt).not.toHaveBeenCalled();
  });

  it('discards a response if the tab navigated while collecting text', async () => {
    const { page, call } = setup();
    page.executeJavaScriptInIsolatedWorld.mockImplementation(async () => {
      page.getURL = () => 'https://example.com/other';
      return 'Private';
    });
    await expect(call('read_page')).rejects.toThrow();
    expect(page.eventNames()).toEqual([]);
  });

  it('releases pending reads and listeners when the renderer stalls', async () => {
    vi.useFakeTimers();
    try {
      const { call, page } = setup();
      page.executeJavaScriptInIsolatedWorld.mockReturnValue(
        new Promise(() => {}),
      );
      const done = expect(call('read_page')).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(45000);
      await done;
      expect(page.eventNames()).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
