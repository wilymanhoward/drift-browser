import { FiltersEngine } from '@ghostery/adblocker';

// Runs in a utility process: parsing all filter lists takes about a second,
// which would freeze every window if it ran on the main process.
process.parentPort.once('message', ({ data }) => {
  try {
    const engine = FiltersEngine.parse((data as string[]).join('\n'), {
      enableCompression: true,
    });
    process.parentPort.postMessage({ engine: engine.serialize() });
  } catch {
    process.parentPort.postMessage({ engine: null });
  }
});
