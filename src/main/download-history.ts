import path from 'node:path';
import type { DownloadState } from '../shared/power';
import type { Settings } from '../shared/settings';
import Store from './profile-store';

type Retention = Settings['downloadRetention'];
export interface RecordEntry {
  state: DownloadState;
  path: string;
}

// Age starts when a transfer finishes. Calendar months clamp to the last day
// of the following month, including February in leap years.
export function expiresAt(timestamp: number, retention: Retention) {
  if (!retention) return Infinity;
  if (retention !== 'month') return timestamp + retention * 86400000;
  const date = new Date(timestamp);
  const day = date.getDate();
  date.setMonth(date.getMonth() + 2, 0);
  date.setDate(Math.min(day, date.getDate()));
  return date.getTime();
}

function restore(input: unknown): RecordEntry[] {
  if (!Array.isArray(input)) throw new Error('Invalid download history');
  const seen = new Set<string>();
  return input
    .map((entry) => {
      const state = entry?.state;
      if (
        !state ||
        typeof state.id !== 'string' ||
        !state.id ||
        state.id.length > 80 ||
        seen.has(state.id) ||
        typeof state.name !== 'string' ||
        state.name.length > 1024 ||
        !Number.isSafeInteger(state.timestamp) ||
        state.timestamp <= 0 ||
        state.timestamp > 8640000000000000 ||
        !Number.isSafeInteger(state.received) ||
        state.received < 0 ||
        !['completed', 'cancelled', 'interrupted'].includes(state.status) ||
        typeof entry.path !== 'string' ||
        entry.path.includes('\0') ||
        (state.status === 'completed' &&
          (!path.isAbsolute(entry.path) ||
            path.basename(entry.path).slice(0, 1024) !== state.name))
      )
        throw new Error('Invalid download record');
      seen.add(state.id);
      return {
        path: state.status === 'completed' ? entry.path : '',
        state: {
          id: state.id,
          name: state.name,
          timestamp: state.timestamp,
          status: state.status,
          received: state.received,
          total: state.received,
          done: true,
          paused: false,
          resumable: false,
          speed: 0,
        },
      };
    })
    .sort((a, b) => b.state.timestamp - a.state.timestamp);
}

// Keep file paths in the main process. No source URLs, referrers or live
// Electron DownloadItem objects are written to history.
export class DownloadHistory {
  version = 0;
  items: RecordEntry[] = [];
  error: string | null = null;
  private store?: Store<{ items: unknown }>;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private retention: Retention,
    private changed: () => void,
    privateWindow: boolean,
  ) {
    if (privateWindow) return;
    try {
      const store = new Store<{ items: unknown }>({ name: 'downloads' });
      const records = store.get('items');
      if (records !== undefined) this.items = restore(records);
      this.store = store;
      this.prune();
    } catch {
      this.error =
        'Download history could not be read. The original file was preserved.';
    }
  }
  setRetention(next: Retention) {
    if (next === this.retention) return;
    this.retention = next;
    this.prune();
  }
  add(entry: RecordEntry) {
    this.items.unshift(entry);
    this.persist();
  }
  remove(id?: string) {
    this.items =
      id === undefined
        ? []
        : this.items.filter((entry) => entry.state.id !== id);
    this.persist();
    this.changed();
  }
  private persist() {
    this.version++;
    if (this.store)
      try {
        this.store.set('items', this.items);
        this.error = null;
      } catch {
        this.error = 'Could not save changes to download history.';
      }
    this.schedule();
  }
  private prune() {
    const now = Date.now();
    const kept = this.items.filter(
      (entry) => expiresAt(entry.state.timestamp, this.retention) > now,
    );
    if (kept.length === this.items.length) return this.schedule();
    this.items = kept;
    this.persist();
    this.changed();
  }
  private schedule() {
    clearTimeout(this.timer);
    if (!this.store || !this.retention || !this.items.length) return;
    let next = Infinity;
    for (const entry of this.items)
      next = Math.min(next, expiresAt(entry.state.timestamp, this.retention));
    this.timer = setTimeout(
      () => this.prune(),
      Math.max(1, Math.min(next - Date.now(), 2147483647)),
    );
    this.timer.unref();
  }
  dispose() {
    clearTimeout(this.timer);
  }
}
