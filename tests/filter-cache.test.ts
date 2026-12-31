import { afterEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { loadFilters, refreshFilters } from '../src/main/privacy';

const { read, deserialize, fork, rename } = vi.hoisted(() => ({
  fork: vi.fn(),
  rename: vi.fn(),
  read: vi.fn(async (file: string): Promise<string | Uint8Array> =>
    file.endsWith('.json')
      ? JSON.stringify({ updatedAt: Date.now() - 500 })
      : file,
  ),
  deserialize: vi.fn((file: string | Uint8Array) => ({
    resources: { scriptlets: [file] },
  })),
}));
vi.mock('electron', () => ({
  app: { getPath: () => 'profile', getAppPath: () => 'app' },
  utilityProcess: { fork },
}));
vi.mock('@ghostery/adblocker', () => ({
  FiltersEngine: { deserialize },
}));
vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(),
  stat: async () => ({ mtimeMs: Date.now() }),
  readFile: read,
  unlink: vi.fn(async () => {}),
  rename,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('loads one full ruleset and replaces cached scriptlets with release resources', async () => {
  vi.useFakeTimers();
  await loadFilters();
  expect(deserialize).toHaveBeenCalledTimes(2);
  expect(deserialize.mock.calls[0][0]).toMatch(/filter-resources\.bin$/);
  expect(deserialize.mock.calls[1][0]).toMatch(/[/\\]engine\.bin$/);
  const [release, cached] = deserialize.mock.results;
  expect(cached.value.resources).toBe(release.value.resources);
});

it('falls back to the bundled engine if the compact resources are unreadable', async () => {
  vi.useFakeTimers();
  deserialize.mockImplementationOnce(() => {
    throw new Error('Invalid snapshot');
  });
  await loadFilters();
  expect(deserialize).toHaveBeenLastCalledWith(
    expect.stringMatching(/full-engine\.bin$/),
  );
});

it('releases the old rule index only after a successful cache replacement', async () => {
  vi.useFakeTimers();
  const previous = new Uint8Array(1024);
  const replacement = new Uint8Array(2048);
  read
    .mockResolvedValueOnce(JSON.stringify({ updatedAt: Date.now() - 500 }))
    .mockResolvedValueOnce('release')
    .mockResolvedValueOnce(previous)
    .mockResolvedValueOnce(replacement)
    .mockResolvedValueOnce(replacement);
  await loadFilters();
  fork.mockImplementation(() => {
    const worker = new EventEmitter();
    return Object.assign(worker, {
      postMessage: () => worker.emit('message', true),
      kill: vi.fn(),
    });
  });
  rename.mockRejectedValueOnce(new Error('Cache locked'));
  await expect(refreshFilters()).rejects.toThrow('Filter updates failed');
  expect(previous.byteLength).toBe(1024);
  await refreshFilters();
  expect(previous.byteLength).toBe(0);
  expect(replacement.byteLength).toBe(2048);
  expect(deserialize.mock.results.at(-1)?.value.resources.scriptlets).toEqual([
    'release',
  ]);
});
