import { it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { BrowserWindow, Session } from 'electron';
import { passwords } from '../src/main/passwords';
import { parsePasswordCommand } from '../src/shared/passwords';

const mock = vi.hoisted(() => ({
  handle: vi.fn(),
  verify: vi.fn(),
  selected: vi.fn(async () => ({ username: 'example', password: 'fixture' })),
}));
vi.mock('electron', () => ({ ipcMain: { handle: mock.handle, on: vi.fn() } }));
vi.mock('../src/main/windows-hello', () => ({ verifyHello: mock.verify }));
vi.mock('../src/main/password-popup', () => ({
  PasswordPopup: class {
    ask() {
      return 0;
    }
  },
}));
vi.mock('../src/main/password-vault', () => ({
  PasswordVault: class {
    windowsHello = false;
    logins = [{ id: '1', origin: 'https://example.test', username: 'example' }];
    never = [];
    selected = mock.selected;
    load() {}
    update(edit: (vault: this) => void) {
      edit(this);
    }
  },
}));

it('requires a fresh verification per fill and for disabling protection', async () => {
  const win = {
    isDestroyed: () => false,
    isFocused: () => true,
  } as BrowserWindow;
  const session = { registerPreloadScript: vi.fn() } as unknown as Session;
  const frame = { url: 'https://example.test/login' };
  const sender = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    mainFrame: frame,
    session,
    focus: vi.fn(),
  });
  passwords.enable(session, () => ({
    win,
    theme: () => ({ css: '', dark: true }),
  }));
  const fill = () =>
    mock.handle.mock.calls[0][1](
      { sender, senderFrame: frame },
      { left: 1, top: 1, bottom: 2 },
    );
  const toggle = (enabled: boolean) =>
    passwords.command(
      parsePasswordCommand({ type: 'windows-hello', enabled }),
      win,
    );
  expect(() =>
    parsePasswordCommand({ type: 'windows-hello', enabled: 'false' }),
  ).toThrow();
  expect(await fill()).toHaveProperty('password');
  expect(mock.verify).not.toHaveBeenCalled();
  mock.verify.mockResolvedValueOnce(null);
  await toggle(true);
  mock.selected.mockClear();
  mock.verify.mockResolvedValueOnce('cancelled');
  expect(await fill()).toBeNull();
  mock.verify.mockResolvedValueOnce('unavailable');
  expect(await fill()).toBeNull();
  mock.verify.mockImplementationOnce(async () => {
    sender.emit('did-start-navigation');
    return null;
  });
  expect(await fill()).toBeNull();
  expect(mock.selected).not.toHaveBeenCalled();
  mock.verify.mockResolvedValueOnce(null);
  expect(await fill()).toHaveProperty('password');
  mock.verify.mockResolvedValueOnce('cancelled');
  expect(await fill()).toBeNull();
  expect(mock.selected).toHaveBeenCalledTimes(1);
  mock.verify.mockResolvedValueOnce('cancelled');
  expect((await toggle(false)).verificationError).toBe('cancelled');
  mock.verify.mockResolvedValueOnce('cancelled');
  expect(await fill()).toBeNull();
  mock.verify.mockResolvedValueOnce(null);
  await toggle(false);
  expect(await fill()).toHaveProperty('password');
  expect(mock.verify.mock.calls.map((call) => call[1])).toEqual([
    'enable',
    'fill',
    'fill',
    'fill',
    'fill',
    'fill',
    'disable',
    'fill',
    'disable',
  ]);
});
