import type { PageFeatures } from '../main/cosmetics';

// A long-lived feed can generate arbitrarily many different IDs and links.
// Bound both the number and length of cached strings. An evicted value is
// checked again, so a cache miss never causes us to skip a hiding rule.
export function recentValues(limit: number, characters: number) {
  let current = new Set<string>();
  let previous: Set<string> | undefined;
  let size = 0;
  return (value: string) => {
    if (current.has(value) || previous?.has(value)) return true;
    if (value.length > characters) return false;
    if (current.size >= limit || size + value.length > characters) {
      previous = current;
      current = new Set();
      size = 0;
    }
    current.add(value);
    size += value.length;
    return false;
  };
}

const ID = 1,
  HREF = 2,
  CLASS = 4,
  ALL = ID | HREF | CLASS;
// Cosmetic rules depend on the presence of IDs, classes and links. Changing
// a container's class doesn't change the feature list of its descendants.
export function observeCosmetics(
  doc: Document,
  publish: (features: PageFeatures) => void,
) {
  const added = new Set<Element>();
  const changed = new Map<Element, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;

  // Deduplicate while reading. Keep only feature strings, never a second
  // array and Set of all matching DOM nodes on large documents.
  const known = {
    ids: recentValues(512, 16384),
    classes: recentValues(1024, 24576),
    hrefs: recentValues(256, 16384),
  };
  const ignored = new Set([
    'br',
    'head',
    'link',
    'meta',
    'script',
    'style',
    's',
  ]);
  const scan = (roots: Iterable<Element>) => {
    let batch: PageFeatures = { ids: [], classes: [], hrefs: [] };
    let characters = 0;
    const add = (key: keyof PageFeatures, value: string | null) => {
      if (value === null || value.length > 2048 || known[key](value)) return;
      // Limit the string payload too. Thousands of long URLs can otherwise
      // occupy megabytes in the renderer and in each serialized IPC copy.
      characters += value.length;
      if (batch[key].push(value) === 5000 || characters >= 65536) {
        publish(batch);
        batch = { ids: [], classes: [], hrefs: [] };
        characters = 0;
      }
    };
    let lastClasses: string | null = null;
    const read = (element: Element, mask = ALL) => {
      if (ignored.has(element.nodeName.toLowerCase())) return;
      if (mask & ID) add('ids', element.getAttribute('id'));
      if (mask & HREF) add('hrefs', element.getAttribute('href'));
      if (!(mask & CLASS)) return;
      // Accessing classList creates a DOMTokenList on every matching node.
      // Repeated rows often share one attribute. Use HTML space characters
      // only, since e.g. a non-breaking space is part of the class name.
      const classes = element.getAttribute('class');
      if (classes && classes !== lastClasses) {
        lastClasses = classes;
        // Stream one token at a time so even a generated class attribute
        // with many thousands of tokens needs no temporary split array.
        let start = 0;
        for (let i = 0; i <= classes.length; i++) {
          if (i < classes.length) {
            const code = classes.charCodeAt(i);
            if (
              code > 32 ||
              (code !== 32 &&
                code !== 9 &&
                code !== 10 &&
                code !== 12 &&
                code !== 13)
            )
              continue;
          }
          if (i > start && i - start <= 2048)
            add('classes', classes.slice(start, i));
          start = i + 1;
        }
      }
    };
    for (const root of roots) {
      if (!root.isConnected) continue;
      // A parent added in the same mutation batch covers this subtree.
      let parent = root.parentElement;
      while (parent && !added.has(parent)) parent = parent.parentElement;
      if (parent) continue;
      read(root);
      if (!root.firstElementChild) continue;
      for (const element of root.querySelectorAll(
        '[id]:not(html):not(body),[class]:not(html):not(body),[href]:not(html):not(body)',
      ))
        read(element);
    }
    for (const [element, mask] of changed)
      if (element.isConnected && !added.has(element)) read(element, mask);
    if (batch.ids.length || batch.classes.length || batch.hrefs.length)
      publish(batch);
  };
  const flush = () => {
    timer = undefined;
    scan(added);
    added.clear();
    changed.clear();
  };
  const observer = new MutationObserver((records) => {
    // Hidden pages stay live. One change invalidates the cosmetic feature
    // snapshot. No further callbacks are needed until the page is visible.
    if (doc.hidden) {
      dirty = true;
      observer.disconnect();
      return;
    }
    for (const record of records) {
      if (record.type === 'attributes') {
        const target = record.target as Element;
        const name = record.attributeName;
        const mask =
          name === 'class'
            ? CLASS
            : name === 'id'
              ? ID
              : name === 'href'
                ? HREF
                : ALL;
        changed.set(target, (changed.get(target) ?? 0) | mask);
      } else
        for (const node of record.addedNodes)
          if (node.nodeType === 1) added.add(node as Element);
    }
    if (!added.size && !changed.size) return;
    if (added.size + changed.size > 512) {
      clearTimeout(timer);
      flush();
    } else timer ??= setTimeout(flush, 25);
  });
  const visibility = () => {
    // Do not discard changes queued just before a visibility transition.
    if (observer.takeRecords().length || timer !== undefined) dirty = true;
    observer.disconnect();
    clearTimeout(timer);
    timer = undefined;
    added.clear();
    changed.clear();
    if (dirty) {
      if (doc.hidden) return;
      scan([doc.documentElement]);
      dirty = false;
    }
    observer.observe(doc.documentElement, {
      attributeFilter: ['class', 'id', 'href'],
      childList: true,
      subtree: true,
    });
  };
  doc.addEventListener('visibilitychange', visibility);
  scan([doc.documentElement]);
  visibility();
}
