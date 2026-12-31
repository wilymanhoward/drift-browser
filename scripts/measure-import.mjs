import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const dir = path.resolve('test-results/import-ram');
const file = path.join(dir, 'Bookmarks');
const modulePath = path.join(dir, 'parser.cjs');
const helper = path.resolve('dist/main/drift-bookmarks.exe');
const mode = process.argv[2];
if (!mode) {
  await mkdir(dir, { recursive: true });
  await build({
    entryPoints: ['src/main/browser-import.ts'],
    platform: 'node',
    bundle: true,
    outfile: modulePath,
  });
  await writeFile(
    file,
    JSON.stringify({
      roots: {
        bar: {
          name: 'Bookmarks',
          children: Array.from({ length: 49000 }, (_, id) => ({
            type: 'url',
            name: 'Saved item ' + id,
            url: 'https://example.com/article/' + id,
            date_added: '13300000000000000',
          })),
        },
      },
    }),
  );
  for (let i = 0; i < 3; i++)
    for (const name of ['js', 'rust']) {
      const p = spawnSync(process.execPath, [process.argv[1], name], {
        stdio: 'inherit',
        windowsHide: true,
      });
      if (p.status !== 0) throw Error('Import failed');
    }
} else {
  const { chromiumBookmarks, streamBookmarks } = createRequire(import.meta.url)(
    modulePath,
  );
  const start = performance.now();
  const { bookmarks, skipped } =
    mode === 'js'
      ? {
          bookmarks: chromiumBookmarks(JSON.parse(readFileSync(file, 'utf8'))),
          skipped: 0,
        }
      : await streamBookmarks(file, helper);
  assert.equal(bookmarks.length + skipped, 49000);
  assert.equal(bookmarks[1999].url, 'https://example.com/article/1999');
  console.log(
    JSON.stringify({
      mode,
      elapsedMs: Math.round(performance.now() - start),
      maxHostKiB: process.resourceUsage().maxRSS,
      retained: bookmarks.length,
      skipped,
    }),
  );
}
