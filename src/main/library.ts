import Store from './profile-store';
import { BackgroundSave } from './background-save';
import { randomUUID } from 'node:crypto';
import type {
  Bookmark,
  BookmarkCommand,
  HistoryEntry,
  LibraryData,
} from '../shared/browser';
import { isWebURL, navigationURL } from '../shared/navigation';

type SavedLibrary = { history: HistoryEntry[]; bookmarks: Bookmark[] };
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}
function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
export function parseLibrary(value: unknown): SavedLibrary | null {
  if (
    !record(value) ||
    !Array.isArray(value.history) ||
    value.history.length > 5000 ||
    !Array.isArray(value.bookmarks) ||
    value.bookmarks.length > 2000
  )
    return null;
  const urls = new Set<string>();
  const ids = new Set<string>();
  const bookmarkURLs = new Set<string>();
  for (const item of value.history) {
    if (
      !record(item) ||
      !text(item.url, 8192) ||
      !isWebURL(item.url) ||
      urls.has(item.url) ||
      !text(item.title, 1024) ||
      !timestamp(item.lastVisited) ||
      !Number.isSafeInteger(item.visits) ||
      (item.visits as number) < 1
    )
      return null;
    urls.add(item.url);
  }
  for (const item of value.bookmarks) {
    if (
      !record(item) ||
      !text(item.id, 80) ||
      !item.id ||
      ids.has(item.id) ||
      !text(item.url, 8192) ||
      !isWebURL(item.url) ||
      bookmarkURLs.has(item.url) ||
      !text(item.title, 1024) ||
      !text(item.folder, 80) ||
      !timestamp(item.createdAt)
    )
      return null;
    ids.add(item.id);
    bookmarkURLs.add(item.url);
  }
  return {
    history: value.history as HistoryEntry[],
    bookmarks: value.bookmarks as Bookmark[],
  };
}
export function parseBookmark(value: unknown): BookmarkCommand {
  if (!record(value)) throw new Error('Invalid bookmark.');
  if (
    value.type === 'remove' &&
    text(value.id, 80) &&
    value.id &&
    Object.keys(value).every((key) => ['type', 'id'].includes(key))
  )
    return { type: 'remove', id: value.id };
  if (
    value.type === 'save' &&
    text(value.url, 8192) &&
    isWebURL(value.url) &&
    text(value.title, 1024) &&
    text(value.folder, 80) &&
    (!('id' in value) || (text(value.id, 80) && !!value.id)) &&
    Object.keys(value).every((key) =>
      ['type', 'id', 'url', 'title', 'folder'].includes(key),
    )
  )
    return {
      type: 'save',
      ...(typeof value.id === 'string' ? { id: value.id } : {}),
      url: navigationURL(value.url),
      title: value.title.trim() || value.url.slice(0, 1024),
      folder: value.folder.trim() || 'Bookmarks',
    };
  throw new Error('Enter a valid web address, title, and folder.');
}
export class BrowserLibrary {
  private value: SavedLibrary = { history: [], bookmarks: [] };
  private store: Store<{ library: unknown }> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saver: BackgroundSave | null = null;
  error: string | null = null;
  constructor(private changed: () => void) {}
  async load() {
    try {
      const store = new Store<{ library: unknown }>({
        name: 'library',
      });
      const raw = store.get('library');
      const parsed = raw === undefined ? this.value : parseLibrary(raw);
      if (!parsed) throw new Error('Invalid saved library.');
      // Normalize older files once. Visits can then update a single entry.
      parsed.history.sort((a, b) => b.lastVisited - a.lastVisited);
      this.value = parsed;
      this.store = store;
      this.saver = new BackgroundSave(store.path);
    } catch {
      this.error =
        'History and bookmark storage is unavailable. The original file is preserved; changes will not be saved.';
    }
  }
  get data(): LibraryData {
    return { ...this.value, error: this.error };
  }
  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saveInBackground(), 250);
    this.changed();
  }
  visit(url: string, title: string, increment: boolean) {
    if (!isWebURL(url)) return;
    const { history } = this.value;
    const index = history.findIndex((item) => item.url === url);
    const previous = history[index];
    const label = (title || url).slice(0, 1024);
    if (!increment) {
      if (!previous || previous.title === label) return;
      history[index] = { ...previous, title: label };
    } else {
      const lastVisited = Date.now();
      if (index >= 0) history.splice(index, 1);
      // Usually zero. Keep ordering even if the system clock moves back.
      let position = 0;
      while (
        position < history.length &&
        history[position].lastVisited > lastVisited
      )
        position++;
      history.splice(position, 0, {
        url,
        title: label,
        lastVisited,
        visits: (previous?.visits ?? 0) + 1,
      });
      if (history.length > 5000) history.pop();
    }
    this.schedule();
  }
  bookmark(command: BookmarkCommand) {
    if (command.type === 'remove') {
      if (!this.value.bookmarks.some((item) => item.id === command.id))
        throw new Error('Bookmark no longer exists.');
      this.value.bookmarks = this.value.bookmarks.filter(
        (item) => item.id !== command.id,
      );
    } else {
      const previous = this.value.bookmarks.find((item) =>
        command.id ? item.id === command.id : item.url === command.url,
      );
      if (command.id && !previous)
        throw new Error('Bookmark no longer exists.');
      if (
        this.value.bookmarks.some(
          (item) => item.url === command.url && item.id !== previous?.id,
        )
      )
        throw new Error('That address is already bookmarked.');
      if (!previous && this.value.bookmarks.length >= 2000)
        throw new Error('The bookmark limit has been reached.');
      this.value.bookmarks = [
        {
          id: previous?.id ?? randomUUID(),
          url: command.url,
          title: command.title,
          folder: command.folder,
          createdAt: previous?.createdAt ?? Date.now(),
        },
        ...this.value.bookmarks.filter((item) => item.id !== previous?.id),
      ];
    }
    this.schedule();
  }
  clearHistory() {
    this.value.history = [];
    this.schedule();
  }
  importBookmarks(items: Omit<Bookmark, 'id'>[]) {
    if (!this.store || this.error)
      throw new Error('Bookmark storage is unavailable.');
    const urls = new Set(this.value.bookmarks.map((bookmark) => bookmark.url));
    const added: Bookmark[] = [];
    let skipped = 0;
    for (const item of items) {
      if (
        urls.has(item.url) ||
        added.length + this.value.bookmarks.length >= 2000
      ) {
        skipped++;
        continue;
      }
      const parsed = parseBookmark({
        type: 'save',
        url: item.url,
        title: item.title,
        folder: item.folder,
      });
      if (parsed.type !== 'save') continue;
      urls.add(parsed.url);
      added.push({ ...item, url: parsed.url, id: randomUUID() });
    }
    const next = {
      ...this.value,
      bookmarks: [...added, ...this.value.bookmarks],
    };
    this.saver?.supersede();
    this.store.set('library', next);
    this.value = next;
    this.changed();
    return { added: added.length, skipped };
  }
  private saveInBackground() {
    clearTimeout(this.timer);
    if (!this.saver) return;
    this.saver.write({ library: this.value }).then(
      () => {
        if (this.error) {
          this.error = null;
          this.changed();
        }
      },
      () => {
        this.error =
          'History and bookmarks could not be saved. Check available disk space and file permissions.';
        this.changed();
      },
    );
  }
  // Synchronous, for quitting and other saves that must land at once.
  flush() {
    clearTimeout(this.timer);
    if (!this.store) return;
    this.saver?.supersede();
    try {
      this.store.set('library', this.value);
      if (this.error) {
        this.error = null;
        this.changed();
      }
    } catch {
      this.error =
        'History and bookmarks could not be saved. Check available disk space and file permissions.';
      this.changed();
    }
  }
}
