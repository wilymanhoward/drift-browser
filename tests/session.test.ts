import { describe, expect, it } from 'vitest';
import {
  parseSession,
  parseSidebar,
  parseTabCommand,
} from '../src/main/session';

const saved = () => ({
  version: 1,
  tabs: [
    {
      id: 'tab-1',
      url: 'https://example.com/',
      title: 'Example',
      muted: false,
    },
  ],
  activeTabId: 'tab-1',
  sidebar: { pinned: false, width: 224 },
});
describe('session validation', () => {
  it('restores only validated data', () => {
    expect(parseSession(saved())).toEqual(saved());
    // Over 1000 tabs keeps the first ones and the active one, not nothing.
    const many = saved();
    many.tabs = Array.from({ length: 1200 }, (_, n) => ({
      id: `tab-${n}`,
      url: 'https://example.com/',
      title: 'Example',
      muted: false,
    }));
    many.activeTabId = 'tab-1100';
    const kept = parseSession(many);
    expect(kept?.tabs).toHaveLength(1000);
    expect(kept?.tabs.some((tab) => tab.id === 'tab-1100')).toBe(true);
  });
  it('allows a tab window to follow the cursor onto a secondary monitor', () => {
    for (const type of ['float-tab', 'drop-tab']) {
      const point = { type, id: 'a', x: -1270, y: 80 };
      expect(parseTabCommand(point)).toEqual(point);
    }
  });
  it.each([
    null,
    {},
    { ...saved(), version: 2 },
    { ...saved(), activeTabId: 'missing' },
    { ...saved(), tabs: [] },
    { ...saved(), tabs: [...saved().tabs, ...saved().tabs] },
    { ...saved(), sidebar: { pinned: true, width: 900 } },
    { ...saved(), tabs: [{ ...saved().tabs[0], url: 'file:///C:/secret' }] },
    { ...saved(), tabs: [{ ...saved().tabs[0], url: 'javascript:alert(1)' }] },
    { ...saved(), tabs: [{ ...saved().tabs[0], muted: 'true' }] },
    {
      ...saved(),
      tabs: [
        {
          ...saved().tabs[0],
          url: `chrome-extension://${'a'.repeat(32)}/${'b'.repeat(8192)}`,
        },
      ],
    },
  ])('rejects damaged or unsafe sessions', (value) => {
    expect(parseSession(value)).toBeNull();
  });
  it('keeps pinned tabs during migration to workspaces', () => {
    const tab = { ...saved().tabs[0], pinned: true, essentialId: 'pin' };
    expect(parseSession({ ...saved(), tabs: [tab] })?.tabs).toEqual([tab]);
  });
  it('ignores malformed and duplicate groups without losing tabs', () => {
    const group = { id: 'g', color: 'blue', name: 'Work', collapsed: false };
    const tab = { ...saved().tabs[0], groupId: group.id };
    const parsed = parseSession({
      ...saved(),
      tabs: [tab],
      groups: [
        { ...group, color: { toString: null } },
        { ...group, color: ['blue'] },
        group,
        { ...group, name: 'Duplicate' },
      ],
    });
    expect(parsed?.groups).toEqual([group]);
    expect(parsed?.tabs).toEqual([tab]);
  });
  it('keeps a saved site icon and drops a bad one', () => {
    const icon = 'data:image/png;base64,iVBORw0KGgo=';
    const withIcon = (favicon: unknown) => ({
      ...saved(),
      tabs: [{ ...saved().tabs[0], favicon }],
    });
    expect(parseSession(withIcon(icon))?.tabs[0].favicon).toBe(icon);
    for (const bad of [
      'https://example.com/favicon.ico',
      'data:text/html;base64,PGgxPg==',
      `data:image/png;base64,${'A'.repeat(20000)}`,
      42,
    ])
      expect(parseSession(withIcon(bad))).toEqual(saved());
  });
});
describe('IPC input validation', () => {
  it('accepts sidebar changes and explicit tab commands', () => {
    expect(parseSidebar({ width: 280, pinned: true })).toEqual({
      width: 280,
      pinned: true,
    });
    expect(parseTabCommand({ type: 'move', id: 'tab-1', index: 0 })).toEqual({
      type: 'move',
      id: 'tab-1',
      index: 0,
    });
    expect(parseTabCommand({ type: 'detach', id: 'tab-1' })).toEqual({
      type: 'detach',
      id: 'tab-1',
    });
  });
  it.each([
    null,
    {},
    { expanded: 'true' },
    { width: NaN },
    { width: 207 },
    { width: 361 },
    { pinned: 1 },
    { expanded: true, unknown: true },
  ])('rejects invalid sidebar payloads', (value) => {
    expect(() => parseSidebar(value)).toThrow();
  });
  it.each([
    null,
    {},
    { type: 'select', id: 3 },
    { type: 'move', id: 'a', index: -1 },
    { type: 'place', id: 'a', position: 'before' },
    { type: 'place', id: 'a', position: 'pin', target: 'b' },
    { type: 'move-group', id: 'a', position: 'pin' },
    { type: 'move-group', id: 'a', position: 'after' },
    { type: 'place', id: 'a', position: 'after', target: '' },
    { type: 'move', id: 'a', index: 1.5 },
    { type: 'erase', id: 'a' },
    { type: ['select'], id: 'a' },
    { type: 'select', id: '' },
    { type: 'close', id: 'a', url: 'https://example.com' },
    { type: 'detach', id: 'a', index: 0 },
    { type: 'float-tab', id: 'a', x: Infinity, y: 20 },
    { type: 'float-tab', id: 'a', x: 50 },
    { type: 'drop-tab', id: 'a', x: 0.2, y: 0 },
    { type: 'drop-tab', id: 'a', x: 0, y: 0, url: 'https://example.com' },
    { type: 'cancel-float', id: 'a', x: 10 },
  ])('rejects invalid tab payloads', (value) => {
    expect(() => parseTabCommand(value)).toThrow();
  });
});
