import { FiltersEngine, parseFilters } from '@ghostery/adblocker';
import { writeFile } from 'node:fs/promises';
import type { CosmeticFilter, NetworkFilter } from '@ghostery/adblocker';

// Compile one family at a time. The first pass's filter objects can be
// collected while the second pass builds its index. Parsing each source
// separately also avoids a second, joined copy of all nine lists.
function compile(lists: string[]) {
  const engine = new FiltersEngine({ config: { enableCompression: true } });
  {
    const newCosmeticFilters: CosmeticFilter[] = [];
    for (const list of lists) {
      const { cosmeticFilters } = parseFilters(list, {
        loadNetworkFilters: false,
      });
      for (const rule of cosmeticFilters) newCosmeticFilters.push(rule);
    }
    engine.update({ newCosmeticFilters });
  }
  {
    const newNetworkFilters: NetworkFilter[] = [];
    for (const list of lists) {
      const { networkFilters } = parseFilters(list, {
        loadCosmeticFilters: false,
      });
      for (const rule of networkFilters) newNetworkFilters.push(rule);
    }
    engine.update({ newNetworkFilters });
  }
  return engine.serialize();
}

// Runs in a utility process: parsing all filter lists takes about a second,
// which would freeze every window if it ran on the main process.
process.parentPort.once('message', async ({ data }) => {
  try {
    const { urls, output } = data as { urls: string[]; output: string };
    const lists = await Promise.all(
      urls.map(async (url) => {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(30000),
        });
        if (!response.ok) throw new Error('Filter download failed');
        const body = await response.text();
        if (body.length < 1000 || /^\s*</.test(body))
          throw new Error('Invalid filter list');
        return body;
      }),
    );
    // The main process validates and promotes this file. Keep the multi-MiB
    // serialized engine out of the utility process message queue.
    await writeFile(output, compile(lists), { flag: 'wx' });
    process.parentPort.postMessage(true);
  } catch {
    process.parentPort.postMessage(false);
  }
});
