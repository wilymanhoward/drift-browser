import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PageFeatures } from '../src/main/cosmetics';
import {
  observeCosmetics,
  recentValues,
} from '../src/preload/cosmetic-monitor';

class Observer {
  static current: Observer;
  watching = false;
  records: MutationRecord[] = [];
  constructor(private callback: MutationCallback) {
    Observer.current = this;
  }
  observe() {
    this.watching = true;
  }
  disconnect() {
    this.watching = false;
  }
  takeRecords() {
    return this.records.splice(0);
  }
  send(record: Partial<MutationRecord>) {
    if (this.watching)
      this.callback(
        [record as MutationRecord],
        this as unknown as MutationObserver,
      );
  }
}
function node(name: string) {
  return {
    nodeType: 1,
    nodeName: 'DIV',
    isConnected: true,
    firstElementChild: {} as Element | null,
    classList: [name],
    getAttribute(key: string) {
      return key === 'class' ? this.classList.join(' ') : null;
    },
    querySelectorAll: vi.fn(() => [] as Element[]),
  };
}
function setup() {
  const root = node('initial');
  const doc = Object.assign(new EventTarget(), {
    documentElement: root,
    hidden: false,
  });
  const updates: PageFeatures[] = [];
  observeCosmetics(doc as unknown as Document, (features) =>
    updates.push(features),
  );
  const visibility = (hidden: boolean) => {
    doc.hidden = hidden;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  return { root, updates, visibility, observer: Observer.current };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('MutationObserver', Observer);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('rechecks evicted features and bounds recent strings by count and length', () => {
  const seen = recentValues(2, 6);
  for (const value of ['a', 'b', 'c', 'd']) expect(seen(value)).toBe(false);
  expect(seen('a')).toBe(true);
  expect(seen('e')).toBe(false);
  expect(seen('a')).toBe(false);
  expect(seen('c')).toBe(true);
  const long = recentValues(10, 6);
  expect(long('first')).toBe(false);
  expect(long('second')).toBe(false);
  expect(long('first')).toBe(true);
  expect(long('third')).toBe(false);
  expect(long('first')).toBe(false);
  expect(long('too long')).toBe(false);
  expect(long('too long')).toBe(false);
});
it('coalesces only mutated attributes and still checks old links after a long feed', () => {
  const { root, updates, observer } = setup();
  let href = 'first';
  const read = vi
    .spyOn(root, 'getAttribute')
    .mockImplementation((key) => (key === 'href' ? href : 'updated'));
  const mutate = (attributeName: string) =>
    observer.send({
      type: 'attributes',
      target: root as unknown as Node,
      attributeName,
    });
  mutate('href');
  mutate('id');
  mutate('href');
  vi.advanceTimersByTime(25);
  expect(read.mock.calls).toEqual([['id'], ['href']]);
  expect(updates.at(-1)).toEqual({
    ids: ['updated'],
    hrefs: ['first'],
    classes: [],
  });
  for (let i = 0; i < 520; i++) {
    href = 'item' + i;
    mutate('href');
    vi.advanceTimersByTime(25);
  }
  href = 'first';
  mutate('href');
  vi.advanceTimersByTime(25);
  expect(updates.flatMap((update) => update.hrefs)).toEqual([
    'first',
    ...Array.from({ length: 520 }, (_, i) => 'item' + i),
    'first',
  ]);
});
it('updates a container class without walking its descendants and ignores text churn', () => {
  const { root, updates, observer } = setup();
  observer.send({
    type: 'childList',
    addedNodes: [{ nodeType: 3 }] as unknown as NodeList,
  });
  expect(vi.getTimerCount()).toBe(0);
  root.classList = ['changed'];
  for (let i = 0; i < 100; i++)
    observer.send({ type: 'attributes', target: root as unknown as Node });
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(25);
  expect(root.querySelectorAll).toHaveBeenCalledTimes(1);
  expect(updates.map((update) => update.classes)).toEqual([
    ['initial'],
    ['changed'],
  ]);
  const branch = node('branch');
  branch.querySelectorAll.mockReturnValue([
    node('child') as unknown as Element,
  ]);
  observer.send({
    type: 'childList',
    addedNodes: [branch] as unknown as NodeList,
  });
  vi.advanceTimersByTime(25);
  expect(updates.at(-1)?.classes).toEqual(['branch', 'child']);
});
it('pauses only after a hidden mutation and catches up once, including pending batches', () => {
  const { root, updates, observer, visibility } = setup();
  visibility(true);
  visibility(false);
  expect(root.querySelectorAll).toHaveBeenCalledTimes(1);
  visibility(true);
  for (let i = 0; i < 100; i++)
    observer.send({ type: 'attributes', target: root as unknown as Node });
  expect(observer.watching).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  root.classList = ['hidden'];
  visibility(false);
  expect(updates.at(-1)?.classes).toEqual(['hidden']);
  expect(observer.watching).toBe(true);
  root.classList = ['queued'];
  observer.send({ type: 'attributes', target: root as unknown as Node });
  visibility(true);
  expect(vi.getTimerCount()).toBe(0);
  visibility(false);
  expect(updates.at(-1)?.classes).toEqual(['queued']);
  expect(root.querySelectorAll).toHaveBeenCalledTimes(3);
});

it('splits large batches, skips oversized values and avoids nested rescans', () => {
  const { updates, observer } = setup();
  const parent = node('branch');
  const child = Object.assign(node('child'), { parentElement: parent });
  child.classList = [
    'x'.repeat(2049),
    ...Array.from({ length: 5001 }, (_, i) => String(i)),
  ];
  parent.querySelectorAll.mockReturnValue([child as unknown as Element]);
  observer.send({
    type: 'childList',
    addedNodes: [child, parent] as unknown as NodeList,
  });
  vi.advanceTimersByTime(25);
  expect(child.querySelectorAll).not.toHaveBeenCalled();
  expect(updates.map((x) => x.classes.length)).toEqual([1, 5000, 2]);
  expect(updates.at(-1)?.classes).toEqual(['4999', '5000']);
});

it('streams class names with HTML whitespace and skips leaf subtree queries', () => {
  const { updates, observer } = setup();
  const leaf = node(' \tred\nblue\f\r green\u00a0gold red \t');
  leaf.firstElementChild = null;
  observer.send({
    type: 'childList',
    addedNodes: [leaf] as unknown as NodeList,
  });
  vi.advanceTimersByTime(25);
  expect(leaf.querySelectorAll).not.toHaveBeenCalled();
  expect(updates.at(-1)?.classes).toEqual(['red', 'blue', 'green\u00a0gold']);
});

it('limits long URL messages without dropping any matches', () => {
  const { updates, observer } = setup();
  const links = Array.from({ length: 75 }, (_, i) =>
    ('item' + i).padEnd(2048, 'x'),
  );
  const branch = node('links');
  branch.querySelectorAll.mockReturnValue(
    links.map((href) => ({
      nodeName: 'A',
      getAttribute: (key: string) => (key === 'href' ? href : null),
    })) as unknown as Element[],
  );
  observer.send({
    type: 'childList',
    addedNodes: [branch] as unknown as NodeList,
  });
  vi.advanceTimersByTime(25);
  expect(updates.flatMap((u) => u.hrefs)).toEqual(links);
  expect(updates.slice(1).map((u) => u.hrefs.length)).toEqual([32, 32, 11]);
});
