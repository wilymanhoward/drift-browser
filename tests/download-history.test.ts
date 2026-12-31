import { beforeEach, afterEach, vi, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { Session, BrowserWindow } from 'electron';
import { DownloadHistory, expiresAt } from '../src/main/download-history';
import { Downloads } from '../src/main/downloads';
import { openDownload } from '../src/main/open-download';
import { DEFAULT_SETTINGS, parseSettings } from '../src/shared/settings';
import { parseDownload } from '../src/shared/power';
const mock = vi.hoisted(() => ({
  dir: '',
  openPath: vi.fn(),
  showMessageBox: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getPath: () => mock.dir },
  shell: mock,
  dialog: mock,
}));
const day = 86400000;
const session = new EventEmitter();
let downloads: Downloads;
let file: string;
function start() {
  const item = Object.assign(new EventEmitter(), {
    getFilename: () => 'original.txt',
    getSavePath: () => file,
    getTotalBytes: () => 0,
    getReceivedBytes: () => 3,
    cancel: vi.fn(),
  });
  session.emit('will-download', {}, item, {});
  return item;
}
function manager(privateWindow = false) {
  return new Downloads(
    session as unknown as Session,
    () => true,
    vi.fn(),
    undefined,
    undefined,
    7,
    privateWindow,
  );
}
beforeEach(() => {
  vi.useFakeTimers();
  mock.dir = mkdtempSync(path.join(tmpdir(), 'drift-history-'));
  file = path.join(mock.dir, 'saved.txt');
  writeFileSync(file, 'abc');
  downloads = manager();
});
afterEach(() => {
  downloads.dispose();
  vi.useRealTimers();
  vi.clearAllMocks();
  rmSync(mock.dir, { recursive: true, force: true });
});
it('restores the Save As name and file, limits the popup and clears only finished records', () => {
  for (let i = 0; i < 8; i++) start().emit('done', {}, 'completed');
  downloads.dispose();
  downloads = manager();
  expect(downloads.state).toHaveLength(5);
  expect(downloads.finished).toHaveLength(8);
  const [entry] = downloads.finished;
  expect(entry.name).toBe('saved.txt');
  expect(entry).not.toHaveProperty('path');
  expect(downloads.file(entry.id)).toBe(file);
  downloads.command({ type: 'remove', id: entry.id });
  expect(() => downloads.file(entry.id)).toThrow();
  start();
  downloads.command(parseDownload({ type: 'clear-finished' }));
  expect(downloads.state.map((t) => t.done)).toEqual([false]);
  expect(readFileSync(file, 'utf8')).toBe('abc');
});
it('expires by finish time while running and on restart', () => {
  const item = start();
  vi.advanceTimersByTime(day);
  item.emit('done', {}, 'completed');
  vi.advanceTimersByTime(2 * day - 1);
  downloads.history.setRetention(2);
  expect(downloads.finished).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(downloads.finished).toEqual([]);
  start().emit('done', {}, 'cancelled');
  downloads.dispose();
  vi.advanceTimersByTime(day * 8);
  downloads = manager();
  expect(downloads.finished).toEqual([]);
});
it('clamps calendar months and honors never and custom days', () => {
  expect(expiresAt(+new Date(2024, 0, 31, 12), 'month')).toBe(
    +new Date(2024, 1, 29, 12),
  );
  downloads.history.setRetention(0);
  start().emit('done', {}, 'completed');
  vi.advanceTimersByTime(45 * day);
  expect(downloads.finished).toHaveLength(1);
  downloads.history.setRetention(33);
  expect(downloads.finished).toHaveLength(0);
});
it('never reads or writes history from private sessions', () => {
  downloads.dispose();
  downloads = manager(true);
  start().emit('done', {}, 'completed');
  expect(downloads.finished).toHaveLength(1);
  expect(existsSync(path.join(mock.dir, 'downloads.json'))).toBe(false);
  downloads.dispose();
  downloads = manager();
  start().emit('done', {}, 'completed');
  downloads.dispose();
  downloads = manager(true);
  expect(downloads.finished).toHaveLength(0);
});
it('preserves unreadable data and refuses missing files', () => {
  start().emit('done', {}, 'completed');
  rmSync(file);
  expect(() => downloads.file(downloads.state[0].id)).toThrow();
  const db = path.join(mock.dir, 'downloads.json');
  writeFileSync(db, 'broken');
  const h = new DownloadHistory(2, vi.fn(), false);
  expect(h.error).toBeTruthy();
  h.remove();
  expect(readFileSync(db, 'utf8')).toBe('broken');
});
it('opens PDFs in Drift and requires confirmation before opening installers', async () => {
  const win = { isDestroyed: () => false } as BrowserWindow;
  const pdf = vi.fn();
  await openDownload(win, 'notes.PDF', pdf);
  expect(pdf).toHaveBeenCalledWith('notes.PDF');
  mock.showMessageBox
    .mockResolvedValueOnce({ response: 0 })
    .mockResolvedValueOnce({ response: 1 });
  await openDownload(win, 'setup.exe', pdf);
  expect(mock.openPath).not.toHaveBeenCalled();
  await openDownload(win, 'setup.exe', pdf);
  expect(mock.openPath).toHaveBeenCalledWith('setup.exe');
  await openDownload(win, file, pdf);
  expect(mock.openPath).toHaveBeenCalledWith(file);
  expect(mock.showMessageBox).toHaveBeenCalledTimes(2);
});
it('validates retention and rejects malformed clear commands', () => {
  for (const downloadRetention of [0, 2, 7, 3650, 'month'])
    expect(
      parseSettings({ ...DEFAULT_SETTINGS, downloadRetention })
        .downloadRetention,
    ).toBe(downloadRetention);
  for (const downloadRetention of [-1, 0.5, 3651, '7'])
    expect(() =>
      parseSettings({ ...DEFAULT_SETTINGS, downloadRetention }),
    ).toThrow();
  expect(() => parseDownload({ type: 'clear-finished', id: '123' })).toThrow();
});
it('does not repopulate cleared history during shutdown', () => {
  const item = start();
  downloads.clearOnExit();
  item.emit('done', {}, 'completed');
  expect(downloads.finished).toEqual([]);
  expect(readFileSync(file, 'utf8')).toBe('abc');
});
