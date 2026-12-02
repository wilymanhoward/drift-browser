import { expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BackgroundSave } from '../src/main/background-save';

it('writes in order and never replaces a later synchronous save', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'drift-save-'));
  const file = path.join(dir, 'library.json');
  const saver = new BackgroundSave(file);
  const first = saver.write({ n: 1 });
  const second = saver.write({ n: 2 });
  await Promise.all([first, second]);
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ n: 2 });

  const pending = saver.write({ n: 3 });
  saver.supersede();
  await writeFile(file, JSON.stringify({ n: 'quit' }));
  await pending;
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ n: 'quit' });
  expect(await readdir(dir)).toEqual(['library.json']);
});
