import { renameSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';

// Writes an electron-store file without blocking the main process on the
// disk. electron-store's own set() writes synchronously, which for megabytes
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
  write(data: unknown): Promise<void> {
    const generation = ++this.generation;
    // electron-store's own format, so it reads the file back as before.
    const text = JSON.stringify(data, undefined, '\t');
    const next = this.queue.then(async () => {
      if (generation !== this.generation) return;
      const tmp = `${this.file}.${generation}.tmp`;
      await writeFile(tmp, text);
      // Checked and renamed in one synchronous step, so no newer save can
      // land in between.
      if (generation === this.generation) renameSync(tmp, this.file);
      else await rm(tmp, { force: true });
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
}
