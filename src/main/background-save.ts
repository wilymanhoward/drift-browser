import { renameSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';

// Writes a profile file without blocking the main process on the
// disk. The store's set() writes synchronously, which for megabytes
// of history or icons stalls every window. Writes land in order, and a
// synchronous save made after (on quit) is never overwritten by an older one.
export class BackgroundSave {
  private generation = 0;
  private queue: Promise<void> = Promise.resolve();
  constructor(private file: string) {}
  // Call before a synchronous save, so pending writes don't replace it.
  supersede() {
    this.generation++;
  }
  async write(data: unknown): Promise<void> {
    // electron-store's own format, so it reads the file back as before.
    const text = JSON.stringify(data);
    // A snapshot we cannot serialize must not cancel a valid queued save.
    if (text === undefined) throw new TypeError('Invalid store snapshot.');
    const generation = ++this.generation;
    const next = this.queue.then(async () => {
      if (generation !== this.generation) return;
      const tmp = `${this.file}.${generation}.tmp`;
      try {
        await writeFile(tmp, text);
        // Check and rename together so a synchronous flush cannot intervene.
        if (generation === this.generation) {
          renameSync(tmp, this.file);
          return;
        }
      } catch (error) {
        // A partial write or failed rename can leave browsing data behind.
        await rm(tmp, { force: true }).catch(() => undefined);
        throw error;
      }
      await rm(tmp, { force: true });
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
}
