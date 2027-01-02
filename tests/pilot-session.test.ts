import { afterEach, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { createPilot } from '../src/main/pilot';

const clipboard = vi.hoisted(() => ({ text: '' }));
vi.mock('electron', () => ({
  clipboard: {
    readText: async () => clipboard.text,
    writeText: async (value: string) => {
      clipboard.text = value;
    },
    clear: () => {
      clipboard.text = '';
    },
  },
}));
afterEach(() => {
  vi.useRealTimers();
  clipboard.text = '';
});

it('expires a window session and never clears a later clipboard entry', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const onStop = vi.fn();
  const pilot = createPilot(
    { isDestroyed: () => false } as BrowserWindow,
    vi.fn(),
    vi.fn(),
    onStop,
  );
  try {
    await pilot.start();
    expect(pilot.status().running).toBe(true);
    await pilot.copy();
    expect(clipboard.text.includes('Bearer ')).toBe(true);
    await vi.advanceTimersByTimeAsync(60000);
    expect(clipboard.text.length).toBe(0);
    await pilot.copy();
    clipboard.text = 'Other content';
    await vi.advanceTimersByTimeAsync(29 * 60000);
    expect(clipboard.text).toBe('Other content');
    expect(onStop).toHaveBeenCalledOnce();
    expect(pilot.status().running).toBe(false);
    await expect(pilot.copy()).rejects.toThrow();
  } finally {
    pilot.stop();
  }
});
