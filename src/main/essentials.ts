import Store from './profile-store';
import { isWebURL } from '../shared/navigation';

export interface Essential {
  id: string;
  url: string;
  title: string;
}

// The profile's Essentials. Every window shows each one as a pinned tab, and
// they outlast restarts and closed windows until the user unpins them.
export class Essentials {
  list: Essential[] = [];
  private store: Store<{ essentials: unknown }> | null = null;
  constructor(private changed: () => void) {}
  async load() {
    try {
      const store = new Store<{ essentials: unknown }>({
        name: 'essentials',
      });
      const raw = store.get('essentials');
      if (Array.isArray(raw)) this.list = raw.filter(valid).slice(0, 50);
      this.store = store;
    } catch {
      // Without storage they still work, for this run only.
    }
  }
  add(essential: Essential) {
    if (!valid(essential) || this.list.some((e) => e.id === essential.id))
      return false;
    this.list = [
      ...this.list,
      { ...essential, title: essential.title.slice(0, 1024) },
    ];
    this.save();
    return true;
  }
  // Whether a saved tab is one of these, so restoring it would add a second
  // copy: linked to an Essential, or a pinned tab at an Essential's address
  // (pinned before its page loaded, or saved by an older build).
  covers(tab: { essentialId?: string; pinned?: boolean; url: string }) {
    return (
      !!tab.essentialId ||
      (tab.pinned === true && this.list.some((e) => e.url === tab.url))
    );
  }
  // Reorder only the slots represented in this workspace.
  reorder(ids: string[]) {
    const byId = new Map(this.list.map((item) => [item.id, item]));
    const order = new Set(ids);
    if (order.size !== ids.length || ids.some((id) => !byId.has(id))) return;
    let index = 0;
    const next = this.list.map((item) =>
      order.has(item.id) ? byId.get(ids[index++])! : item,
    );
    if (next.every((item, i) => item === this.list[i])) return;
    this.list = next;
    this.save();
  }
  remove(id: string) {
    if (!this.list.some((e) => e.id === id)) return;
    this.list = this.list.filter((e) => e.id !== id);
    this.save();
  }
  private save() {
    try {
      this.store?.set('essentials', this.list);
    } catch {
      /* Kept for this run; the next change tries again. */
    }
    this.changed();
  }
}

function valid(value: unknown): value is Essential {
  const v = value as Essential;
  return (
    !!v &&
    typeof v.id === 'string' &&
    /^[a-z\d-]{1,80}$/i.test(v.id) &&
    typeof v.url === 'string' &&
    isWebURL(v.url) &&
    typeof v.title === 'string'
  );
}
