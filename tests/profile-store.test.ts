import { it, expect, vi } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Store from '../src/main/profile-store';

vi.mock('electron', () => ({
  app: { getPath: () => mkdtempSync(path.join(tmpdir(), 'drift-profile-')) },
}));
it('preserves legacy sibling keys and sees background saves without a retained copy', () => {
  const store = new Store<{ session: unknown; windows: unknown }>({
    name: 'session',
  });
  expect(store.get('session')).toBeUndefined();
  writeFileSync(
    store.path,
    JSON.stringify({ session: { id: 'old' }, extra: true }),
  );
  store.set({ session: { id: 'new' }, windows: [] });
  expect(JSON.parse(readFileSync(store.path, 'utf8'))).toEqual({
    session: { id: 'new' },
    extra: true,
    windows: [],
  });
  store.delete('windows');
  expect(store.get('windows')).toBeUndefined();
  writeFileSync(store.path, JSON.stringify({ session: { id: 'background' } }));
  expect(store.get('session')).toEqual({ id: 'background' });
});
it('does not overwrite unreadable profile files', () => {
  const store = new Store<{ library: unknown }>({ name: 'library' });
  for (const input of ['{incomplete', 'null', '[]']) {
    writeFileSync(store.path, input);
    expect(() => store.set('library', {})).toThrow();
    expect(readFileSync(store.path, 'utf8')).toBe(input);
  }
});
it('keeps a bounded session fingerprint and preserves sibling data across updates', () => {
  const store = new Store<{ session: string; windows: string[] }>({
    name: 'session',
  });
  const snapshot = { session: 'x'.repeat(64000), windows: ['two'] };
  const key = store.saveSnapshot(snapshot, '');
  expect(key).toHaveLength(64);
  expect(store.read()).toEqual(snapshot);
  const read = vi.spyOn(store, 'read');
  expect(store.saveSnapshot(snapshot, key)).toEqual(key);
  expect(read).not.toHaveBeenCalled();
  writeFileSync(store.path, JSON.stringify({ extra: true }));
  const update = { ...snapshot, windows: ['three'] };
  expect(store.saveSnapshot(update, key)).not.toBe(key);
  expect(store.read()).toEqual({ ...update, extra: true });
  writeFileSync(store.path, '{broken');
  expect(() => store.saveSnapshot(update, key)).toThrow();
  expect(readFileSync(store.path, 'utf8')).toBe('{broken');
});
