import { app } from 'electron';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { writeFileSync } from 'atomically';

// Drift validates each payload in its owning module. Keep the existing flat
// JSON envelope, including unknown sibling keys, without loading a schema
// compiler or retaining a second copy of the profile in the main process.
export default class ProfileStore<T extends Record<string, unknown>> {
  readonly path: string;
  constructor({ name }: { name: string }) {
    if (!/^[a-z-]+$/.test(name)) throw new Error('Invalid profile store name');
    this.path = path.join(app.getPath('userData'), name + '.json');
  }
  read(): Partial<T> {
    let text: string;
    try {
      text = readFileSync(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new Error('Invalid profile file');
    return data as Partial<T>;
  }
  get<K extends keyof T>(key: K) {
    const data = this.read();
    return Object.hasOwn(data, key) ? data[key] : undefined;
  }
  private save(data: Partial<T>) {
    writeFileSync(this.path, JSON.stringify(data, null, '\t'), { mode: 0o600 });
  }
  // Session saves can include thousands of data-URL icons. Compare a
  // fixed-size fingerprint without keeping another copy of those strings.
  // Only the session owner calls this, with all of its keys in one snapshot.
  saveSnapshot(data: T, previous: string) {
    const text = JSON.stringify(data);
    const fingerprint = createHash('sha256').update(text).digest('hex');
    if (previous === fingerprint) return previous;
    const existing = this.read();
    if (Object.keys(existing).some((key) => !Object.hasOwn(data, key)))
      this.save({ ...existing, ...data });
    else writeFileSync(this.path, text, { mode: 0o600 });
    return fingerprint;
  }
  set<K extends keyof T>(key: K, value: T[K]): void;
  set(patch: Partial<T>): void;
  set(key: string | Partial<T>, value?: unknown) {
    this.save({
      ...this.read(),
      ...(typeof key === 'string' ? { [key]: value } : key),
    });
  }
  delete(key: keyof T) {
    const data = this.read();
    if (!Object.hasOwn(data, key)) return;
    delete data[key];
    this.save(data);
  }
}
