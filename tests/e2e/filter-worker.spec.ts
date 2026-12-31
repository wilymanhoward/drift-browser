import { _electron as electron, test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { FiltersEngine } from '@ghostery/adblocker';
import { chromeWindow } from './helpers';

test('filter utility downloads local lists and rejects invalid data', async () => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (pair): pair is [string, string] => pair[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + test.info().outputPath('profile')],
    env,
  });
  const server = createServer((req, res) =>
    res.end(
      req.url === '/bad'
        ? '<html>oops</html>'
        : Array.from(
            { length: 120 },
            (_, i) => '||example' + i + '.test^',
          ).join('\n'),
    ),
  );
  try {
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    await chromeWindow(app);
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const run = (suffix: string) =>
      app.evaluate(
        async ({ utilityProcess }, { entry, url, output }) =>
          new Promise<boolean>((resolve, reject) => {
            const worker = utilityProcess.fork(entry);
            worker.once('exit', () =>
              reject(new Error('Filter process exited before replying')),
            );
            worker.once('message', (written: boolean) => {
              resolve(written);
              worker.kill();
            });
            worker.postMessage({ urls: [url], output });
          }),
        {
          entry: path.resolve('dist/main/filter-worker.cjs'),
          output: test.info().outputPath(suffix.slice(1) + '.bin'),
          url: origin + suffix,
        },
      );
    const result = await run('/list');
    expect(result).toBe(true);
    const bytes = await readFile(test.info().outputPath('list.bin'));
    expect(FiltersEngine.deserialize(bytes)).toBeDefined();
    expect(await run('/bad')).toBe(false);
    await expect(
      readFile(test.info().outputPath('bad.bin')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await app.close();
    server.close();
  }
});
