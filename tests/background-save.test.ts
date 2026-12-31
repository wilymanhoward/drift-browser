import { expect, it, onTestFinished } from 'vitest';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BackgroundSave } from '../src/main/background-save';

async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), 'drift-save-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'library.json');
  return { dir, file, saver: new BackgroundSave(file) };
}

it('writes in order and never replaces a later synchronous save', async () => {
  const { dir, file, saver } = await setup();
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

it('cleans up on failed replacement and accepts the next save', async () => {
  const { dir, file, saver } = await setup();
  await mkdir(file);
  await expect(saver.write({ n: 1 })).rejects.toThrow();
  expect(await readdir(dir)).toEqual(['library.json']);
  await rmdir(file);
  await saver.write({ n: 2 });
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ n: 2 });
});

it('rejects unserializable data without dropping a queued save', async () => {
  const { file, saver } = await setup();
  const pending = saver.write({ n: 1 });
  await expect(saver.write({ n: BigInt(2) })).rejects.toThrow();
  await pending;
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ n: 1 });
});
