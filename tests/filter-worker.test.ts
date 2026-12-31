import { expect, it, vi } from 'vitest';
import { FiltersEngine } from '@ghostery/adblocker';

const { writeFile } = vi.hoisted(() => ({ writeFile: vi.fn() }));
vi.mock('node:fs/promises', () => ({ writeFile }));

it('compiles separate lists to the same rules as a single parse', async () => {
  const padding = '! ' + '.'.repeat(1000) + '\n';
  const lists = [
    padding + '||ads.example^\nnews.example##.sponsor\n||tracker.example^',
    padding + '@@||ads.example/allowed\nnews.example#@#.sponsor\n##.banner',
  ];
  const reply = vi.fn();
  let start!: (event: {
    data: { urls: string[]; output: string };
  }) => Promise<void>;
  const parentPort = {
    once: (_: string, listener: typeof start) => {
      start = listener;
    },
    postMessage: reply,
  };
  vi.stubGlobal(
    'process',
    Object.assign(Object.create(process), { parentPort }),
  );
  vi.stubGlobal(
    'fetch',
    async (url: string) => new Response(lists[Number(url)]),
  );
  try {
    await import('../src/main/filter-worker');
    await start({ data: { urls: ['0', '1'], output: 'cache.tmp' } });
    const expected = FiltersEngine.parse(lists.join('\n'), {
      enableCompression: true,
    }).serialize();
    expect(writeFile).toHaveBeenCalledWith('cache.tmp', expected, {
      flag: 'wx',
    });
    expect(reply).toHaveBeenCalledWith(true);
    writeFile.mockRejectedValueOnce(new Error('Disk full'));
    await start({ data: { urls: ['0', '1'], output: 'cache.tmp' } });
    expect(reply).toHaveBeenLastCalledWith(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
