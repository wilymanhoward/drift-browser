import { browsingPreferences } from './web-preferences';
import {
  BrowserWindow,
  Menu,
  WebContentsView,
  app,
  screen,
  systemPreferences,
  nativeImage,
  nativeTheme,
  webContents,
} from 'electron';
import type { BaseWindow, Input, NavigationEntry, WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DEFAULT_WORKSPACE } from '../shared/power';
import type { Workspace, WorkspaceCommand } from '../shared/power';
import {
  CONTENT_INSET,
  HOT_ZONE,
  TOP_BAR,
  SPLIT_TOOLBAR_HEIGHT,
  TOPBAR_SLIDE,
  SIDEBAR_SLIDE,
  GROUP_COLORS,
  workspaceRows,
} from '../shared/browser';
import type {
  GroupColor,
  TabGroup,
  BrowserState,
  TabCommand,
  TabState,
  SidebarUpdate,
} from '../shared/browser';
import { DEFAULT_SIDEBAR } from './session';
import { listeners } from './listeners';
import { readDescription, readSnapshot } from './tab-card';
import { readImageBody } from './image-body';
import type { TabCardDetails } from './tab-card';
import type { SavedSession, SavedTab } from './session';
import type { SiteIcons } from './site-icons';
import type { Essentials } from './essentials';
import { PAGE_ACTIONS } from '../shared/page-tools';
import { cornerRadius, shortcutAction } from '../shared/settings';
import type { PageAction } from '../shared/page-tools';
import {
  isPageURL,
  isAppURL,
  isWebURL,
  navigationURL,
  NEW_TAB_URL,
  SETTINGS_URL,
  chatCommand,
} from '../shared/navigation';
import { readPage, sendChatPrompt } from './claude-send';

// A fast address submission can supersede drift://newtab/ before it commits.
// Electron sometimes reports only Chromium's numeric cancellation code.
function navigationCancelled(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    (('errno' in cause && cause.errno === -3) ||
      ('code' in cause && cause.code === 'ERR_ABORTED') ||
      /^(?:ERR_ABORTED\b|\s*\(-3\) loading )/.test(cause.message))
  );
}

// Image types a favicon may come in, told apart by their first bytes, since
// many servers send icons as application/octet-stream, text/plain or untyped.
function sniffImage(bytes: Buffer): string | null {
  const head = bytes.subarray(0, 16);
  if (head.length >= 4 && head.readUInt32BE(0) === 0x00000100)
    return 'image/x-icon';
  if (head.length >= 8 && head.readUInt32BE(0) === 0x89504e47)
    return 'image/png';
  if (head.subarray(0, 3).toString('latin1') === 'GIF') return 'image/gif';
  if (
    head.length >= 3 &&
    head[0] === 0xff &&
    head[1] === 0xd8 &&
    head[2] === 0xff
  )
    return 'image/jpeg';
  if (
    head.subarray(0, 4).toString('latin1') === 'RIFF' &&
    head.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'image/webp';
  if (head.subarray(0, 2).toString('latin1') === 'BM') return 'image/bmp';
  const text = bytes
    .subarray(0, 512)
    .toString('utf8')
    .trimStart()
    .toLowerCase();
  if (
    text.startsWith('<svg') ||
    (text.startsWith('<?xml') && text.includes('<svg'))
  )
    return 'image/svg+xml';
  return null;
}
// Icons the chrome UI shows are drawn at 16 to 20 pixels, so larger ones are
// scaled down to keep tab state and the saved session small.
const FAVICON_SIZE = 32;
function iconDataURL(bytes: Buffer, type: string) {
  if (type !== 'image/svg+xml') {
    const image = nativeImage.createFromBuffer(bytes);
    if (!image.isEmpty()) {
      const { width, height } = image.getSize();
      return (
        width > FAVICON_SIZE || height > FAVICON_SIZE
          ? image.resize(
              width >= height
                ? { width: FAVICON_SIZE, quality: 'best' }
                : { height: FAVICON_SIZE, quality: 'best' },
            )
          : image
      ).toDataURL();
    }
  }
  // Formats nativeImage cannot read (SVG, GIF, WebP) are shown as they came,
  // up to the size a saved session keeps: every tab update carries them.
  if (bytes.length > 12 * 1024) return null;
  return `data:${type};base64,${bytes.toString('base64')}`;
}
// An icon a page gives inline, as data:image/...;base64 or percent-encoded.
function inlineIcon(url: string) {
  if (url.length > 3 * 1024 * 1024 + 100) return null;
  const match = /^data:(image\/[\w.+-]+)(;base64)?,(.*)$/is.exec(url);
  if (!match) return null;
  try {
    const bytes = match[2]
      ? Buffer.from(match[3], 'base64')
      : Buffer.from(decodeURIComponent(match[3]), 'utf8');
    if (!bytes.length || bytes.length > 1024 * 1024) return null;
    const type = sniffImage(bytes) ?? match[1].toLowerCase();
    return iconDataURL(bytes, type);
  } catch {
    return null;
  }
}
// A page's favicon as a data: URL, read with the page's own session. Tries
// each candidate in turn, since the first one a page lists can be missing,
// then the site's /favicon.ico. The request is sent the way a page asks for
// an image, since some servers refuse bare requests or hotlinked icons.
export async function faviconData(
  page: Pick<WebContents, 'session' | 'isDestroyed'>,
  urls: string[],
  pageURL: string,
  signal?: AbortSignal,
) {
  const candidates = urls.filter(
    (url) => isWebURL(url) || /^data:image\//i.test(url),
  );
  if (isWebURL(pageURL)) {
    const fallback = new URL('/favicon.ico', pageURL).href;
    if (!candidates.includes(fallback)) candidates.push(fallback);
  }
  for (const url of candidates) {
    if (signal?.aborted || page.isDestroyed()) return null;
    if (url.startsWith('data:')) {
      const data = inlineIcon(url);
      if (data) return data;
      continue;
    }
    try {
      const response = await page.session.fetch(url, {
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(8000)])
          : AbortSignal.timeout(8000),
        headers: {
          Accept:
            'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
          'Sec-Fetch-Dest': 'image',
          ...(isWebURL(pageURL) && { Referer: `${originOf(pageURL)}/` }),
        },
      });
      const bytes = await readImageBody(response, 1024 * 1024);
      if (signal?.aborted) return null;
      if (!bytes) continue;
      const declared = response.headers
        .get('content-type')
        ?.split(';')[0]
        .trim()
        .toLowerCase();
      // The bytes decide first: servers often label icons wrongly.
      const type =
        sniffImage(bytes) ??
        (declared && /^image\/[\w.+-]+$/.test(declared) ? declared : null);
      if (!type) continue;
      const data = iconDataURL(bytes, type);
      if (data) return data;
    } catch {
      /* Try the next candidate. */
    }
  }
  return null;
}
function originOf(url: string) {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}
// Favicons small enough to keep in the saved session, so restored tabs show
// their icon before they are first opened.
const SAVED_FAVICON_LIMIT = 16 * 1024;
interface Tab {
  interacted?: boolean;
  // Last values sent to the native view. Only this manager positions a page.
  layout?: {
    bounds: Electron.Rectangle;
    transparent: boolean;
    radius: number;
    visible: boolean;
  };
  refreshHome?: boolean;
  previewSourceId?: string;
  view?: WebContentsView;
  state: TabState;
  navigationURL: string;
  lastActive: number;
  suspended?: ClosedTab;
  unwire?: () => void;
  // Set on a pinned tab that stands for one of the profile's Essentials.
  essentialId?: string;
  // Last description and preview read for the hover card; kept while asleep.
  details?: { url: string; description: string; snapshot: string | null };
}
type LiveTab = Tab & { view: WebContentsView };
function hasView(tab: Tab): tab is LiveTab {
  return !!tab.view && !tab.state.unloaded;
}
interface ClosedTab {
  tab: SavedTab;
  index: number;
  history: NavigationEntry[];
  historyIndex: number;
}
// A tab taken out of one window, page still alive, for another to adopt.
export interface MovedTab {
  tab: Tab;
  workspaces: Workspace[];
  sidebar: { pinned: boolean; width: number };
}

export class TabManager {
  private tabs: Tab[] = [];
  private readonly pendingCards = new WeakMap<
    Tab,
    {
      url: string;
      snapshot: boolean;
      read: Promise<[string | null, string | null]>;
    }
  >();
  private activeId = '';
  private closed: ClosedTab[] = [];
  private sidebar = { ...DEFAULT_SIDEBAR, expanded: false };
  private disposed = false;
  private restoring = false;
  private overlay: BrowserState['overlay'] = null;
  get currentOverlay() {
    return this.overlay;
  }
  tabInfo(id: string) {
    const tab = this.tabs.find((t) => t.state.id === id && !t.previewSourceId);
    return tab ? { ...tab.state } : null;
  }
  private settingsSource?: { id: string; url: string };
  get privacyTarget() {
    if (this.active.state.url !== SETTINGS_URL) return this.active;
    const source = this.settingsSource;
    return (
      this.tabs.find(
        (t): t is LiveTab =>
          !!source &&
          t.state.id === source.id &&
          t.state.url === source.url &&
          t.state.workspaceId === this.workspaceId &&
          hasView(t) &&
          !t.view.webContents.isDestroyed(),
      ) ?? this.active
    );
  }
  private settingsStart: BrowserState['settingsStart'] = 'general';
  private overlayVersion = 0;
  private workspaces: Workspace[] = [{ ...DEFAULT_WORKSPACE }];
  private workspaceId = DEFAULT_WORKSPACE.id;
  private groups: TabGroup[] = [];
  private compact = false;
  private compactPreview: BrowserState['compactPreview'] = null;
  private peekVersion = 0;
  private split: BrowserState['split'] = null;
  private previewClosing: {
    id: string;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private htmlFullscreen = false;
  private topbarShown = false;
  // The auto-hidden top bar stays up until then, whatever the cursor does.
  private topbarHeldUntil = 0;
  private cursorTimer?: ReturnType<typeof setInterval>;
  private cursorPeriod = 0;
  private cursorOutside = 0;
  // Page top while the toolbar slides; null when at rest.
  private slidingTop: number | null = null;
  private slideTimer?: ReturnType<typeof setInterval>;
  private sideTimer?: ReturnType<typeof setInterval>;
  private slidingSide: number | null = null;
  private sleepTimer: ReturnType<typeof setInterval>;
  constructor(
    private win: BrowserWindow,
    private changed: () => void,
    private visited: (url: string, title: string, increment: boolean) => void,
    private environment: {
      partition: string;
      privateWindow: boolean;
      // Returns a cleanup that undoes the window-specific hooks.
      track: (page: WebContents, adopted: boolean) => () => void;
      settings: () => import('../shared/settings').Settings;
      // A short message over the page, written by Drift, not the site.
      notice: (notice: import('./page-notice').Notice) => void;
      closeFind: () => void;
      findActive: () => boolean;
      stopPilot?: () => boolean;
      pageAction: (action: PageAction) => void;
      icons: SiteIcons;
      essentials: Essentials;
    },
  ) {
    this.sleepTimer = setInterval(() => this.sleepInactive(), 30000);
    this.sleepTimer.unref();
  }
  private syncCursorWatch(enabled: boolean) {
    // The renderer's hot zone reveals the bar on mouseenter. Keep a slower
    // fallback for frameless edges where Windows swallows that event. Only a
    // visible bar needs the 60 ms cadence for its existing hide delay.
    const period = enabled ? (this.topbarShown ? 60 : 240) : 0;
    if (this.cursorPeriod === period) return;
    this.cursorPeriod = period;
    clearInterval(this.cursorTimer);
    this.cursorOutside = 0;
    if (period) {
      this.cursorTimer = setInterval(() => this.watchCursor(), period);
      this.cursorTimer.unref();
    } else this.cursorTimer = undefined;
  }
  private watchCursor() {
    if (
      this.disposed ||
      this.win.isDestroyed() ||
      !this.win.isVisible() ||
      this.win.isMinimized() ||
      this.htmlFullscreen ||
      this.environment.settings().toolbarLayout !== 'top' ||
      !this.environment.settings().autoHideTopBar
    )
      return;
    const point = screen.getCursorScreenPoint();
    // Content bounds, because a maximized frameless window's outer bounds
    // reach past the screen edge on Windows.
    const bounds = this.win.getContentBounds();
    const y = point.y - bounds.y;
    const inside =
      point.x >= bounds.x &&
      point.x < bounds.x + bounds.width &&
      y >= 0 &&
      y < bounds.height;
    if (!this.topbarShown) {
      if (inside && y <= 6) this.updateSidebar({ topbar: true });
      return;
    }
    // This is the only place that hides the bar: its empty space is a drag
    // region, which never reports hover to the renderer.
    if (
      this.overlay ||
      (inside && y < TOP_BAR + 8) ||
      Date.now() < this.topbarHeldUntil
    ) {
      this.cursorOutside = 0;
    } else if (++this.cursorOutside > 7) {
      this.cursorOutside = 0;
      this.updateSidebar({ topbar: false });
    }
  }
  private dropEssential(tab: Tab) {
    const id = tab.essentialId;
    tab.essentialId = undefined;
    if (id) this.environment.essentials.remove(id);
  }
  // Brings this window's pinned tabs in line with the profile's Essentials:
  // missing ones arrive asleep, and ones removed elsewhere leave.
  syncEssentials() {
    if (this.disposed || this.win.isDestroyed()) return;
    const store = this.environment.essentials;
    const linked = () => new Set(this.tabs.map((t) => t.essentialId));
    // Pinned tabs saved before Essentials were shared join the list, or link
    // to an Essential with the same address another window already added.
    for (const tab of this.tabs) {
      if (!tab.state.pinned || tab.essentialId || tab.previewSourceId) continue;
      const same = store.list.find(
        (e) => e.url === tab.state.url && !linked().has(e.id),
      );
      tab.essentialId = same?.id ?? randomUUID();
      if (
        !same &&
        !store.add({
          id: tab.essentialId,
          url: tab.state.url,
          title: tab.state.title,
        })
      )
        tab.essentialId = undefined;
    }
    for (const essential of store.list)
      if (!linked().has(essential.id))
        this.restoreTab(
          {
            id: randomUUID(),
            essentialId: essential.id,
            url: essential.url,
            title: essential.title,
            muted: false,
            workspaceId: this.workspaceId,
            pinned: true,
          },
          true,
        );
    const ids = new Set(store.list.map((e) => e.id));
    for (const tab of [...this.tabs]) {
      if (!tab.essentialId || ids.has(tab.essentialId)) continue;
      tab.essentialId = undefined;
      // A tile that was never opened here just goes; an open page is kept
      // as an ordinary tab.
      if (tab.state.unloaded && tab.state.id !== this.activeId)
        this.close(tab.state.id);
      else tab.state.pinned = false;
    }
    const rank = new Map(store.list.map((item, index) => [item.id, index]));
    const linkedTabs = this.tabs.filter((t) => t.essentialId);
    linkedTabs.sort(
      (a, b) => rank.get(a.essentialId!)! - rank.get(b.essentialId!)!,
    );
    let slot = 0;
    this.tabs = this.tabs.map((t) => (t.essentialId ? linkedTabs[slot++] : t));
    this.emit();
  }
  // Adds a tab to a group, a new one in the next unused color if none given,
  // and moves it beside the group's other tabs.
  private group(tab: Tab, group?: TabGroup) {
    if (!group) {
      const used = new Set(this.groups.map((g) => g.color));
      const colors = Object.keys(GROUP_COLORS) as GroupColor[];
      group = {
        id: randomUUID(),
        name: `Group ${this.groups.length + 1}`,
        color: colors.find((c) => !used.has(c)) ?? 'grey',
        collapsed: false,
      };
      this.groups.push(group);
    }
    const id = group.id;
    tab.state.groupId = id;
    group.collapsed = false;
    let last = -1;
    this.tabs.forEach((t, index) => {
      if (t !== tab && t.state.groupId === id) last = index;
    });
    if (last >= 0)
      this.move(tab.state.id, last + (this.tabs.indexOf(tab) > last ? 1 : 0));
    this.emit();
  }
  private groupCommand(
    command: Extract<
      TabCommand,
      { type: 'group-menu' | 'group-toggle' | 'group-rename' }
    >,
  ) {
    const group = this.groups.find((g) => g.id === command.id);
    if (!group) throw new Error('Unknown group.');
    const members = () => this.tabs.filter((t) => t.state.groupId === group.id);
    if (command.type === 'group-toggle') group.collapsed = !group.collapsed;
    else if (command.type === 'group-rename')
      group.name = command.name.trim().slice(0, 40) || group.name;
    else
      Menu.buildFromTemplate([
        ...(Object.keys(GROUP_COLORS) as GroupColor[]).map((color) => ({
          label: color[0].toUpperCase() + color.slice(1),
          type: 'radio' as const,
          checked: group.color === color,
          click: () => {
            group.color = color;
            this.emit();
          },
        })),
        { type: 'separator' },
        {
          label: 'Ungroup',
          click: () => {
            for (const t of members()) t.state.groupId = undefined;
            this.emit();
          },
        },
        {
          label: 'Close group',
          click: () => {
            for (const t of members()) this.close(t.state.id);
          },
        },
      ]).popup({ window: this.win });
    this.emit();
  }
  // Brings a saved window's tabs into this one, after Drift opened a new tab
  // instead of the last session. Essentials are already here and are skipped
  // (also a pinned copy saved without its link, which came back doubled);
  // an untouched new tab gives way to the restored tabs.
  restoreSaved(saved: SavedSession) {
    this.restoreBatch(saved, true);
  }
  // Defer layout and group pruning until the last member has been inserted.
  private restoreBatch(saved: SavedSession, merge: boolean) {
    this.restoring = true;
    try {
      if (merge) this.mergeSaved(saved);
      else {
        this.workspaces = saved.workspaces ?? [{ ...DEFAULT_WORKSPACE }];
        this.groups = saved.groups ?? [];
        this.workspaceId = saved.activeWorkspaceId ?? this.workspaces[0].id;
        this.sidebar = { ...saved.sidebar, expanded: saved.sidebar.pinned };
        this.activeId = saved.activeTabId;
        for (const tab of saved.tabs)
          this.restoreTab(tab, tab.id !== saved.activeTabId && !tab.pinned);
        this.select(saved.activeTabId);
      }
    } finally {
      this.restoring = false;
    }
    this.layout();
    this.emit();
  }
  private mergeSaved(saved: SavedSession) {
    const blank =
      this.tabs.filter((t) => !t.state.pinned).length === 1
        ? this.tabs.find((t) => !t.state.pinned && t.state.url === NEW_TAB_URL)
        : undefined;
    for (const workspace of saved.workspaces ?? [])
      if (!this.workspaces.some((w) => w.id === workspace.id))
        this.workspaces.push(workspace);
    for (const group of saved.groups ?? [])
      if (!this.groups.some((g) => g.id === group.id)) this.groups.push(group);
    let active: string | undefined;
    for (const tab of saved.tabs) {
      if (this.environment.essentials.covers(tab)) continue;
      if (this.tabs.some((t) => t.state.id === tab.id)) continue;
      this.restoreTab(tab, tab.id !== saved.activeTabId);
      if (tab.id === saved.activeTabId) active = tab.id;
    }
    if (active) this.select(active);
    if (blank && this.tabs.length > 1) this.close(blank.state.id);
  }
  restore(saved: SavedSession | null) {
    if (saved) this.restoreBatch(saved, false);
    else this.create();
  }
  get state(): Omit<
    BrowserState,
    | 'storageError'
    | 'settings'
    | 'dark'
    | 'find'
    | 'zoomPercent'
    | 'extensions'
    | 'downloadVersion'
    | 'downloadHistoryVersion'
  > {
    return {
      ...this.active.state,
      tabs: this.tabs
        .filter((tab) => !tab.previewSourceId)
        .map((tab) => ({ ...tab.state })),
      groups: this.groups.map((g) => ({ ...g })),
      activeTabId: this.active.previewSourceId ?? this.activeId,
      maximized: this.win.isMaximized(),
      canReopen: this.closed.length > 0,
      sidebar: { ...this.sidebar },
      sidebarPosition: this.environment.settings().sidebarPosition,
      overlay: this.overlay,
      settingsStart: this.settingsStart,
      privateWindow: this.environment.privateWindow,
      workspaces: this.workspaces.map((w) => ({ ...w })),
      activeWorkspaceId: this.workspaceId,
      compact: this.compact,
      compactPreview: this.compactPreview,
      split: this.split,
      htmlFullscreen: this.htmlFullscreen,
      ...this.topbar(),
    };
  }
  get saved(): SavedSession {
    return {
      version: 1,
      tabs: this.tabs
        .filter((tab) => !tab.previewSourceId)
        .map(({ state, essentialId }) => ({
          id: state.id,
          url: state.url,
          title: state.title.slice(0, 1024),
          muted: state.muted,
          workspaceId: state.workspaceId,
          pinned: state.pinned,
          ...(essentialId && { essentialId }),
          ...(state.groupId && { groupId: state.groupId }),
          ...(state.favicon && state.favicon.length <= SAVED_FAVICON_LIMIT
            ? { favicon: state.favicon }
            : {}),
        })),
      activeTabId: this.active.previewSourceId ?? this.activeId,
      sidebar: { pinned: this.sidebar.pinned, width: this.sidebar.width },
      workspaces: this.workspaces,
      activeWorkspaceId: this.workspaceId,
      groups: this.groups,
    };
  }
  get active() {
    return this.tabs.find(
      (tab): tab is LiveTab => tab.state.id === this.activeId && hasView(tab),
    )!;
  }
  idOf(page: WebContents) {
    return this.tabs.find(
      (t) => hasView(t) && t.view.webContents?.id === page.id,
    )?.state.id;
  }
  // The page of a tab with media, if it is awake.
  mediaPage(id: string) {
    const tab = this.tabs.find((t) => t.state.id === id);
    const page = tab?.view?.webContents;
    return tab?.state.media &&
      !tab.state.unloaded &&
      page &&
      !page.isDestroyed()
      ? page
      : null;
  }
  owns(page: WebContents) {
    return this.tabs.some(
      (t) => hasView(t) && t.view.webContents?.id === page.id,
    );
  }
  private emit() {
    if (this.restoring) return;
    // A group lasts as long as it has tabs.
    this.groups = this.groups.filter((g) =>
      this.tabs.some((t) => t.state.groupId === g.id),
    );
    if (
      !this.disposed &&
      this.tabs.some((t) => t.state.id === this.activeId && hasView(t))
    )
      this.changed();
  }
  private makeTab(target: string, deferred: boolean, saved?: SavedTab): Tab {
    return {
      navigationURL: target,
      lastActive: Date.now(),
      state: {
        id: saved?.id ?? randomUUID(),
        url: target,
        title: saved?.title ?? (target === NEW_TAB_URL ? 'New tab' : ''),
        loading: !deferred,
        canGoBack: false,
        canGoForward: false,
        error: null,
        favicon: saved?.favicon ?? this.environment.icons.get(target),
        audible: false,
        muted: saved?.muted ?? false,
        workspaceId: this.workspaces.some((w) => w.id === saved?.workspaceId)
          ? saved!.workspaceId!
          : this.workspaceId,
        pinned: saved?.pinned ?? false,
        groupId: saved?.groupId,
        unloaded: deferred,
      },
    };
  }
  private restoreTab(saved: SavedTab, deferred: boolean) {
    if (!deferred) {
      this.create(saved.url, saved, false).essentialId = saved.essentialId;
      return;
    }
    // Sleeping tabs need only metadata. Their first selection creates the view.
    const target = navigationURL(saved.url);
    const tab = this.makeTab(target, true, saved);
    tab.essentialId = saved.essentialId;
    this.tabs.push(tab);
    // makeTab uses saved and cached icons. A cache miss waits for navigation
    // so restoring a session doesn't contact every sleeping site at startup.
  }
  create(
    url = NEW_TAB_URL,
    saved?: SavedTab,
    select = true,
    history?: ClosedTab,
    previewSourceId?: string,
    load?: Electron.LoadURLOptions,
  ): LiveTab {
    const target = navigationURL(url);
    const view = new WebContentsView({
      webPreferences: {
        ...browsingPreferences,
        partition: this.environment.partition,
        preload: path.join(
          __dirname,
          previewSourceId
            ? '../preload/preview.cjs'
            : '../preload/gestures.cjs',
        ),
      },
    });
    const tab = {
      ...this.makeTab(target, false, saved),
      previewSourceId,
      view,
    };
    const page = view.webContents;
    this.tabs.push(tab);
    view.setVisible(false);
    // Attach hidden so Chromium doesn't briefly present a new background
    // page or an overlay's blank tab before the first layout.
    this.win.contentView.addChildView(view);
    page.setAudioMuted(tab.state.muted);
    const update = this.wire(tab, false);
    if (select || !this.activeId) this.select(tab.state.id);
    else this.layout();
    const loading = history?.history.length
      ? page.navigationHistory.restore({
          entries: history.history,
          index: history.historyIndex,
        })
      : page.loadURL(target, load);
    void loading.catch((cause) => {
      if (
        !page.isDestroyed() &&
        tab.navigationURL === target &&
        !navigationCancelled(cause)
      ) {
        tab.state.error =
          'This page could not be loaded. Check the address and your connection.';
        update(true);
      }
    });
    this.emit();
    return tab;
  }
  // Page listeners are bound to this window, so a moved tab is unwired from
  // its old window and wired again in the new one.
  private wire(tab: LiveTab, adopted: boolean) {
    const page = tab.view.webContents;
    const { on, off } = listeners(page);
    // Which site the shown icon belongs to, and the latest icon fetch.
    let faviconOrigin = tab.state.favicon ? originOf(tab.state.url) : '';
    let faviconRequest:
      | { controller: AbortController; urls: string[]; origin: string }
      | undefined;
    const untrack = this.environment.track(page, adopted);
    // Electron disables pinch by default. Enable it on each web document,
    // including after a renderer swap. Visual zoom stays separate from the
    // saved per-site page zoom and pinching back stops at the normal viewport.
    on('dom-ready', () => {
      if (!isWebURL(page.getURL())) return;
      void page.setVisualZoomLevelLimits(1, 4).catch(() => {
        // The frame may have navigated or closed while the IPC was in flight.
      });
    });
    // A page can close itself (window.close() after a sign-in); its tab goes too.
    on('destroyed', () => {
      faviconRequest?.controller.abort();
      if (
        !this.disposed &&
        !tab.state.unloaded &&
        // A destroyed page leaves its view empty; a woken tab has a new one.
        (!tab.view.webContents || tab.view.webContents === page) &&
        this.tabs.includes(tab)
      )
        this.close(tab.state.id);
    });
    on('ipc-message', (event, channel, direction) => {
      if (
        channel !== 'drift:history-swipe' ||
        this.disposed ||
        this.overlay ||
        !tab.view.getVisible() ||
        page.isDestroyed() ||
        event.senderFrame !== page.mainFrame ||
        !isWebURL(page.getURL())
      )
        return;
      const history = page.navigationHistory;
      if (direction === 'back' && history.canGoBack()) history.goBack();
      else if (direction === 'forward' && history.canGoForward())
        history.goForward();
    });
    if (tab.previewSourceId) {
      on('dom-ready', () => this.updatePreviewControl(tab));
      on('ipc-message', (event, channel, ...args) => {
        if (event.senderFrame !== page.mainFrame || this.preview !== tab)
          return;
        if (
          channel === 'drift:close-preview' &&
          args.length === 1 &&
          typeof args[0] === 'boolean'
        )
          this.animatePreviewClose(tab, args[0]);
        else if (
          channel === 'drift:preview-close-finished' &&
          !args.length &&
          this.previewClosing?.id === tab.state.id
        )
          this.close(tab.state.id);
      });
    }
    tab.unwire = () => {
      faviconRequest?.controller.abort();
      untrack();
      off();
    };
    // Several Chromium events can report the same state. Avoid publishing all
    // tabs, scheduling a session write and repainting the sidebar in that case.
    // Navigation may already have changed state before the loading event.
    let navigationChanged = false;
    const update = (changed = false, currentTitle?: string) => {
      if (this.disposed || page.isDestroyed() || !this.tabs.includes(tab))
        return;
      const state = tab.state;
      const title = (currentTitle ?? page.getTitle()) || state.title;
      const loading = page.isLoading();
      const canGoBack = page.navigationHistory.canGoBack();
      const canGoForward = page.navigationHistory.canGoForward();
      const audible = page.isCurrentlyAudible();
      if (
        !changed &&
        !navigationChanged &&
        title === state.title &&
        loading === state.loading &&
        canGoBack === state.canGoBack &&
        canGoForward === state.canGoForward &&
        audible === state.audible
      )
        return;
      navigationChanged = false;
      state.title = title;
      state.loading = loading;
      state.canGoBack = canGoBack;
      state.canGoForward = canGoForward;
      state.audible = audible;
      this.emit();
    };
    // A duplicate title notification would otherwise rebuild and sort the
    // entire history, even when the address and title are unchanged.
    let visitedURL = '';
    let visitedTitle = '';
    const visit = (url: string, increment: boolean) => {
      const title = page.getTitle();
      const shortTitle = title.slice(0, 1024);
      if (increment || url !== visitedURL || shortTitle !== visitedTitle) {
        this.visited(url, title, increment);
        visitedURL = url;
        visitedTitle = shortTitle;
      }
      update(increment, title);
    };
    on('did-start-navigation', (_event, url, _inPlace, mainFrame) => {
      if (mainFrame) {
        navigationChanged = true;
        tab.navigationURL = url;
        if (isPageURL(url)) tab.state.url = url;
        tab.state.error = null;
      }
    });
    on('did-start-loading', () => {
      const hadError = tab.state.error !== null;
      tab.state.error = null;
      update(hadError);
    });
    on('did-stop-loading', () => {
      update();
      if (
        tab.state.id !== this.activeId &&
        this.environment.settings().visualMode === 'performance'
      )
        this.limitAwake();
    });
    on('did-navigate', (_event, url) => {
      tab.interacted = false;
      this.pendingCards.delete(tab);
      tab.details = undefined;
      if (url !== NEW_TAB_URL) tab.refreshHome = false;
      // A new document drops the old icon; in-page navigations keep theirs,
      // since the page will not announce it again.
      faviconRequest?.controller.abort();
      faviconRequest = undefined;
      if (originOf(url) !== faviconOrigin) {
        tab.state.favicon = null;
      }
      tab.state.media = undefined;
      if (isPageURL(url)) tab.state.url = url;
      visit(url, true);
    });
    on('did-navigate-in-page', (_event, url, mainFrame) => {
      if (mainFrame && isPageURL(url)) {
        if (tab.details && tab.details.url !== url) tab.details = undefined;
        tab.state.url = url;
        visit(url, true);
        return;
      }
      update();
    });
    on('page-title-updated', () => {
      visit(tab.state.url, false);
    });
    // The now-playing card follows sound itself: element events also fire
    // for silent previews and muted ads.
    on('audio-state-changed', () => {
      const previous = tab.state.media;
      if (page.isCurrentlyAudible()) tab.state.media = 'playing';
      else if (tab.state.media === 'playing') tab.state.media = 'paused';
      update(previous !== tab.state.media);
    });
    on('page-favicon-updated', (_event, urls) => {
      const pageURL = page.getURL();
      const origin = originOf(pageURL);
      // Chromium may announce identical candidates several times while a
      // page is loading. Keep the in-flight fetch for this document only.
      const pending = faviconRequest;
      if (
        pending?.origin === origin &&
        pending.urls.length === urls.length &&
        urls.every((url, index) => url === pending.urls[index])
      )
        return;
      pending?.controller.abort();
      const request = new AbortController();
      faviconRequest = { controller: request, urls, origin };
      // Fetched here, through the page's own session and Shields, so the
      // chrome UI shows a data: image and never loads page-chosen addresses.
      // The current icon stays until a new one arrives, and a slow answer
      // for an older request never replaces a newer one.
      void faviconData(page, urls, pageURL, request.signal).then((data) => {
        if (
          !request.signal.aborted &&
          !page.isDestroyed() &&
          this.tabs.includes(tab)
        ) {
          faviconRequest = undefined;
          const previous = tab.state.favicon;
          if (data) {
            tab.state.favicon = data;
            faviconOrigin = origin;
            this.environment.icons.set(pageURL, data);
          } else if (faviconOrigin !== origin) {
            tab.state.favicon = null;
            faviconOrigin = '';
          }
          update(previous !== tab.state.favicon);
        }
      });
    });
    on('did-fail-load', (_event, code, _description, url, mainFrame) => {
      if (mainFrame && code !== -3 && url === tab.navigationURL) {
        tab.state.error =
          'This page could not be loaded. Check the address and your connection.';
        update(true);
      }
    });
    on('render-process-gone', () => {
      tab.state.error = 'The page stopped responding. Reload to try again.';
      update(true);
    });
    on('will-navigate', (event, url) => {
      // Web pages cannot send a tab to Drift's own pages or to local files.
      if (
        (url.startsWith('drift:') && !page.getURL().startsWith('drift:')) ||
        (url.startsWith('file:') && !page.getURL().startsWith('file:'))
      ) {
        event.preventDefault();
        return;
      }
      // Only the trusted new tab page can initiate a chat command.
      const asked =
        page.getURL() === NEW_TAB_URL && url.startsWith(`${NEW_TAB_URL}?chat=`);
      if (asked) {
        event.preventDefault();
        this.askChat(new URL(url).searchParams.get('chat') ?? '');
        return;
      }
      if (page.getURL() === NEW_TAB_URL && url === `${NEW_TAB_URL}?settings`) {
        event.preventDefault();
        this.openSettings('home');
      } else if (
        page.getURL() === NEW_TAB_URL &&
        (url === `${NEW_TAB_URL}?add-site` ||
          url === `${NEW_TAB_URL}?bookmarks`)
      ) {
        event.preventDefault();
        void this.openOverlay('bookmarks');
      } else if (
        page.getURL() === NEW_TAB_URL &&
        url === `${NEW_TAB_URL}?tabs`
      ) {
        event.preventDefault();
        void this.openOverlay('command');
        // App links go on to Chromium, which asks the user before opening the app.
      } else if (
        !isPageURL(url) &&
        !isAppURL(url) &&
        // The new tab box posts a pasted image for a chat command here; the
        // drift: protocol handler checks the post.
        !(
          page.getURL() === NEW_TAB_URL &&
          (url === `${NEW_TAB_URL}chat` || url === `${NEW_TAB_URL}welcome`)
        )
      )
        event.preventDefault();
    });
    on('will-redirect', (event, url) => {
      if (
        (!isPageURL(url) && !isAppURL(url)) ||
        url.startsWith('drift:') ||
        url.startsWith('file:')
      )
        event.preventDefault();
    });
    // Sign-in and payment popups keep window.opener, so the page that opened
    // them hears back. They stay sandboxed and open further links as tabs.
    on('did-create-window', (popup) => {
      const contents = popup.webContents;
      // The title bar always names the site, so a pop-up can't pass itself
      // off as another site's sign-in by its page title alone.
      const retitle = (title = contents.getTitle()) => {
        if (popup.isDestroyed()) return;
        const site = siteName(contents.getURL());
        popup.setTitle(site ? (title ? `${site} — ${title}` : site) : title);
      };
      contents.on('page-title-updated', (event, title) => {
        event.preventDefault();
        retitle(title);
      });
      contents.on('did-navigate', () => retitle());
      contents.on('did-navigate-in-page', () => retitle());
      const popupActivation = userActivation();
      contents.on('before-mouse-event', (_event, mouse) =>
        popupActivation.mouse(mouse),
      );
      contents.on('before-input-event', (_event, input) =>
        popupActivation.key(input),
      );
      contents.setWindowOpenHandler(({ url }) => {
        if (isWebURL(url) && !this.disposed && popupActivation.consume())
          this.create(url);
        return { action: 'deny' };
      });
      contents.on('will-navigate', (event, url) => {
        if (!isWebURL(url) && !isAppURL(url)) event.preventDefault();
      });
      contents.on('will-redirect', (event, url) => {
        if (!isWebURL(url) && !isAppURL(url)) event.preventDefault();
      });
    });
    let splitClickAt = 0;
    const activation = userActivation();
    on('before-mouse-event', (_event, mouse) => {
      activation.mouse(mouse);
      if (mouse.type === 'mouseDown') tab.interacted = true;
      if (mouse.type !== 'mouseDown' && mouse.type !== 'mouseUp') return;
      splitClickAt = mouse.button === 'left' ? Date.now() : 0;
    });
    page.setWindowOpenHandler(({ url, disposition }) => {
      // Chromium distinguishes modified clicks; the mouse button excludes middle-click.
      const splitLink =
        disposition === 'background-tab' && Date.now() - splitClickAt < 1000;
      splitClickAt = 0;
      // Pop-up blocker: a page opens a window or tab only right after a click
      // or key press, and only one per press, as in Chrome.
      if (!activation.consume()) {
        if (isWebURL(url) && !this.disposed) {
          const site = siteName(page.getURL());
          this.environment.notice({
            text: `Pop-up blocked${site ? ` on ${site}` : ''}`,
            action: {
              label: 'Open',
              run: () => {
                if (!this.disposed) this.create(url);
              },
            },
            wait: 8000,
          });
        }
        return { action: 'deny' };
      }
      if (disposition === 'new-window' && isWebURL(url) && !this.disposed)
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: this.win,
            width: 520,
            height: 680,
            autoHideMenuBar: true,
            backgroundColor: '#ffffff',
            webPreferences: {
              ...browsingPreferences,
            },
          },
        };
      // A new-window app link opens from this tab instead, through the same prompt.
      if (isAppURL(url)) void page.loadURL(url).catch(() => {});
      else if (isWebURL(url)) {
        if (splitLink) {
          this.openPreview(tab, url);
        } else this.create(url);
      }
      return { action: 'deny' };
    });
    on('before-input-event', (event, input) => {
      activation.key(input);
      if (input.type === 'keyDown') tab.interacted = true;
      // Native focus events can arrive after the first key in a newly focused page.
      if (input.type === 'keyDown' && this.activeId !== tab.state.id)
        this.select(tab.state.id);
      if (this.shortcut(input)) event.preventDefault();
    });
    on('enter-html-full-screen', () => {
      if (this.disposed) return;
      this.select(tab.state.id);
      this.environment.closeFind();
      this.htmlFullscreen = true;
      this.compactPreview = null;
      this.layout();
      this.emit();
      // Says who took the screen, so a page can't draw a fake browser or
      // desktop without the user knowing how to get out.
      const site = siteName(page.getURL());
      this.environment.notice({
        text: `${site || 'This page'} is now full screen. Press Esc to exit.`,
      });
    });
    on('leave-html-full-screen', () => {
      this.htmlFullscreen = false;
      if (!this.disposed && !this.win.isDestroyed()) {
        this.layout();
        this.emit();
      }
    });
    on('focus', () => {
      // A new tab's page can take focus as it loads, after the overlay opened.
      // Focusing inside this event is ignored, so the overlay takes it back just after.
      if (this.overlay)
        return void setTimeout(() => {
          if (this.overlay && !this.win.isDestroyed())
            this.win.webContents.focus();
        });
      if (
        this.split?.ids.includes(tab.state.id) &&
        this.activeId !== tab.state.id
      ) {
        this.activeId = tab.state.id;
        this.environment.closeFind();
        tab.lastActive = Date.now();
        this.emit();
      }
    });
    return update;
  }
  select(id: string) {
    if (!this.tabs.some((tab) => tab.state.id === id))
      throw new Error('Unknown tab.');
    if (this.preview && !this.split?.ids.includes(id)) this.dismissPreview();
    const chosen = this.wake(id);
    // Choosing a tab in a folded group opens the group.
    const folded = this.groups.find((g) => g.id === chosen.state.groupId);
    if (folded) folded.collapsed = false;
    const changedTab = id !== this.activeId;
    if (changedTab && chosen.state.url === SETTINGS_URL) {
      const previous = this.tabs.find((t) => t.state.id === this.activeId);
      this.settingsSource = previous
        ? { id: previous.state.id, url: previous.state.url }
        : undefined;
    }
    if (this.workspaceId !== chosen.state.workspaceId) this.split = null;
    if (this.split && !this.split.ids.includes(id))
      this.split.ids[this.split.ids.indexOf(this.activeId)] = id;
    this.workspaceId = chosen.state.workspaceId;
    // Idle time for the tab being left starts now, not when it was opened.
    const previous = this.tabs.find((t) => t.state.id === this.activeId);
    if (changedTab && previous) {
      previous.lastActive = Date.now();
      if (this.environment.settings().visualMode === 'appearance')
        void this.remember(previous, true);
    }
    this.activeId = id;
    if (changedTab) this.environment.closeFind();
    chosen.lastActive = Date.now();
    this.layout();
    this.emit();
    this.limitAwake();
  }
  close(id: string) {
    if (this.preview?.state.id === id) {
      this.dismissPreview();
      this.layout();
      this.emit();
      return;
    }
    if (this.preview?.previewSourceId === id) this.dismissPreview();
    const index = this.tabs.findIndex((tab) => tab.state.id === id);
    if (index < 0) throw new Error('Unknown tab.');
    const tab = this.tabs[index];
    if (this.htmlFullscreen && id === this.activeId) {
      this.htmlFullscreen = false;
      this.win.setFullScreen(false);
    }
    const page = tab.view?.webContents;
    this.closed.push({
      tab: {
        id: tab.state.id,
        url: tab.state.url,
        title: tab.state.title,
        muted: tab.state.muted,
        workspaceId: tab.state.workspaceId,
        pinned: tab.state.pinned,
      },
      index,
      // A page that closed itself has no history left to keep.
      history:
        tab.suspended?.history ??
        (!page || page.isDestroyed()
          ? []
          : page.navigationHistory.getAllEntries()),
      historyIndex:
        tab.suspended?.historyIndex ??
        (!page || page.isDestroyed()
          ? 0
          : page.navigationHistory.getActiveIndex()),
    });
    this.closed = this.closed.slice(-25);
    this.tabs.splice(index, 1);
    // Closing an Essential removes it, as unpinning does, from every window.
    // Only once the tab is gone, or the sync it sets off pins it back.
    this.dropEssential(tab);
    if (tab.view && !this.win.isDestroyed())
      this.win.contentView.removeChildView(tab.view);
    if (page && !page.isDestroyed()) {
      tab.unwire?.();
      tab.unwire = undefined;
      // Ctrl+W can arrive before a duplicated tab has committed its first
      // navigation. Let the input handler and focus change finish first.
      if (page.isLoadingMainFrame()) {
        page.stop();
        setImmediate(() => {
          if (!page.isDestroyed()) page.close();
        });
      } else page.close();
    }
    if (this.split?.ids.includes(id)) this.split = null;
    const siblings = this.tabs.filter(
      (t) => t.state.workspaceId === this.workspaceId,
    );
    if (!siblings.length) this.create();
    else if (this.activeId === id)
      this.select(siblings[Math.min(index, siblings.length - 1)].state.id);
    this.layout();
    this.emit();
  }
  reopen() {
    const closed = this.closed.pop();
    if (!closed) return;
    const tab = this.create(closed.tab.url, closed.tab, true, closed);
    this.move(tab.state.id, Math.min(closed.index, this.tabs.length - 1));
  }
  private floating?: Tab;
  // During a drag the original tab still owns its page. Only the view changes
  // hosts, so canceling preserves the list, selection, groups and pin state.
  floatView(id: string, host: BaseWindow) {
    if (!this.tabs.some((t) => t.state.id === id && !t.previewSourceId))
      throw new Error('Unknown tab.');
    const tab = this.wake(id);
    if (!hasView(tab) || tab.view.webContents.isDestroyed())
      throw new Error('Page unavailable.');
    this.floating = tab;
    this.win.contentView.removeChildView(tab.view);
    host.contentView.addChildView(tab.view);
    this.resizeFloat(host);
    tab.view.setBorderRadius(0);
    tab.view.setVisible(true);
    this.layout();
  }
  resizeFloat(host: BaseWindow) {
    const tab = this.floating;
    if (!tab || !hasView(tab) || tab.view.webContents.isDestroyed()) return;
    const [width, height] = host.getContentSize();
    tab.view.setBounds({ x: 0, y: 0, width, height });
  }
  restoreView(host: BaseWindow) {
    const tab = this.floating;
    this.floating = undefined;
    if (!tab || !hasView(tab) || tab.view.webContents.isDestroyed()) return;
    if (!host.isDestroyed()) host.contentView.removeChildView(tab.view);
    if (this.win.isDestroyed() || !this.tabs.includes(tab)) return;
    tab.view.setVisible(false);
    this.win.contentView.addChildView(tab.view);
    tab.layout = undefined;
    this.layout();
  }
  // Takes a tab out of this window without closing its page.
  detach(id: string): MovedTab {
    if (this.preview?.state.id === id)
      throw new Error('Preview pages cannot be moved.');
    if (this.preview?.previewSourceId === id) this.dismissPreview();
    const index = this.tabs.findIndex((tab) => tab.state.id === id);
    if (index < 0) throw new Error('Unknown tab.');
    const tab = this.tabs[index];
    if (this.htmlFullscreen && id === this.activeId) {
      this.htmlFullscreen = false;
      this.win.setFullScreen(false);
    }
    if (id === this.activeId) this.environment.closeFind();
    tab.unwire?.();
    if (tab.view && this.win.contentView.children.includes(tab.view))
      this.win.contentView.removeChildView(tab.view);
    this.tabs.splice(index, 1);
    if (this.split?.ids.includes(id)) this.split = null;
    // The Essential stays here; its page moves on as an ordinary tab.
    if (tab.essentialId) {
      tab.essentialId = undefined;
      tab.state.pinned = false;
      this.syncEssentials();
    }
    const siblings = this.tabs.filter(
      (t) => t.state.workspaceId === this.workspaceId,
    );
    if (!siblings.length) this.create();
    else if (this.activeId === id)
      this.select(siblings[Math.min(index, siblings.length - 1)].state.id);
    this.layout();
    this.emit();
    return {
      tab,
      workspaces: this.workspaces.map((w) => ({ ...w })),
      sidebar: { pinned: this.sidebar.pinned, width: this.sidebar.width },
    };
  }
  // Takes in a tab detached from another window. A fresh window inherits the
  // source window's workspaces; an existing one files it under the current one.
  adopt({ tab, workspaces, sidebar }: MovedTab) {
    if (!this.tabs.length) {
      this.workspaces = workspaces;
      this.workspaceId = tab.state.workspaceId;
      this.sidebar = { ...this.sidebar, ...sidebar, expanded: sidebar.pinned };
    } else tab.state.workspaceId = this.workspaceId;
    // Its group stays behind in the other window.
    tab.state.groupId = undefined;
    if (tab.suspended) tab.suspended.tab.workspaceId = tab.state.workspaceId;
    tab.lastActive = Date.now();
    this.tabs.push(tab);
    // A sleeping tab has no page left; selecting it wakes it in this window.
    if (
      hasView(tab) &&
      tab.view.webContents &&
      !tab.view.webContents.isDestroyed()
    ) {
      tab.view.setVisible(false);
      this.win.contentView.addChildView(tab.view);
      tab.layout = undefined;
      this.wire(tab, true);
    }
    this.select(tab.state.id);
  }
  private move(id: string, index: number) {
    const current = this.tabs.findIndex((tab) => tab.state.id === id);
    if (current < 0 || index >= this.tabs.length)
      throw new Error('Invalid tab position.');
    this.tabs.splice(index, 0, this.tabs.splice(current, 1)[0]);
    this.emit();
  }
  private setPinned(tab: Tab, pinned: boolean) {
    if (tab.state.pinned === pinned) return;
    tab.state.pinned = pinned;
    tab.state.groupId = undefined;
    if (!pinned) return this.dropEssential(tab);
    tab.essentialId = randomUUID();
    if (
      !this.environment.essentials.add({
        id: tab.essentialId,
        url: tab.state.url,
        title: tab.state.title,
      })
    )
      tab.essentialId = undefined;
  }
  private place(tab: Tab, command: Extract<TabCommand, { type: 'place' }>) {
    const visible = (t: Tab) =>
      !t.previewSourceId && t.state.workspaceId === this.workspaceId;
    if (!visible(tab)) throw new Error('Tab is outside this workspace.');
    const target =
      'target' in command
        ? this.tabs.find((t) => t.state.id === command.target && visible(t))
        : undefined;
    if ('target' in command && !target) throw new Error('Unknown drop target.');
    if (target === tab) return;
    const pinned = target?.state.pinned ?? command.position === 'pin';
    this.setPinned(tab, pinned);
    const groupId = pinned ? undefined : target?.state.groupId;
    const group = this.groups.find((g) => g.id === groupId);
    if (group && tab.state.groupId !== groupId) group.collapsed = false;
    tab.state.groupId = groupId;
    // Remove first. Pinning may also have synchronized other windows, so
    // resolve the insertion point from the live target, never a stale index.
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    let index = this.tabs.length;
    if (target)
      index = this.tabs.indexOf(target) + Number(command.position === 'after');
    else if (command.position === 'start') {
      const first = this.tabs.findIndex((t) => visible(t) && !t.state.pinned);
      if (first >= 0) index = first;
    }
    this.tabs.splice(index, 0, tab);
    if (tab.essentialId)
      this.environment.essentials.reorder(
        this.tabs
          .filter(visible)
          .flatMap((t) => (t.essentialId ? [t.essentialId] : [])),
      );
    this.emit();
  }
  private moveGroup(command: Extract<TabCommand, { type: 'move-group' }>) {
    const { rows, members } = workspaceRows(
      this.tabs.filter((t) => !t.previewSourceId),
      this.workspaceId,
      (t) => t.state,
    );
    const source = members.get(command.id);
    if (!source) throw new Error('Unknown group in this workspace.');
    rows.splice(rows.indexOf(source), 1);
    let index = command.position === 'start' ? 0 : rows.length;
    if ('target' in command) {
      if (source.some((t) => t.state.id === command.target)) return;
      index = rows.findIndex((row) =>
        Array.isArray(row)
          ? row.some((t) => t.state.id === command.target)
          : row.state.id === command.target,
      );
      if (index < 0) throw new Error('Unknown group drop target.');
      if (command.position === 'after') index++;
    }
    rows.splice(index, 0, source);
    const ordered = rows.flat();
    let slot = 0;
    // Only replace regular slots. Live views, pins and other workspaces stay put.
    this.tabs = this.tabs.map((t) =>
      !t.previewSourceId &&
      !t.state.pinned &&
      t.state.workspaceId === this.workspaceId
        ? ordered[slot++]
        : t,
    );
    this.emit();
  }
  command(command: TabCommand) {
    if (command.type === 'move-group') return this.moveGroup(command);
    if (
      command.type === 'group-menu' ||
      command.type === 'group-toggle' ||
      command.type === 'group-rename'
    )
      return this.groupCommand(command);
    const tab = this.tabs.find((tab) => tab.state.id === command.id);
    if (!tab) throw new Error('Unknown tab.');
    const peers = this.tabs.filter(
      (t) =>
        !t.previewSourceId &&
        t.state.workspaceId === tab.state.workspaceId &&
        t.state.pinned === tab.state.pinned,
    );
    const peerIndex = peers.indexOf(tab);
    switch (command.type) {
      case 'select':
        this.select(command.id);
        break;
      case 'close':
        this.close(command.id);
        break;
      case 'move':
        this.move(command.id, command.index);
        break;
      case 'place':
        this.place(tab, command);
        break;
      case 'duplicate':
        this.create(tab.state.url, {
          ...tab.state,
          id: randomUUID(),
          pinned: false,
        });
        break;
      case 'group': {
        // Dropped on a group: joins it. Dropped among ungrouped tabs: leaves.
        const group = this.groups.find((g) => g.id === command.group);
        if (command.group && !group) throw new Error('Unknown group.');
        if (tab.state.pinned) break;
        if (group) this.group(tab, group);
        else {
          tab.state.groupId = undefined;
          this.emit();
        }
        break;
      }
      case 'pin':
        this.setPinned(tab, !tab.state.pinned);
        this.emit();
        break;
      case 'sleep':
        this.sleep(tab);
        break;
      case 'split':
        this.toggleSplit(tab.state.id);
        break;
      case 'play-pause':
        if (tab.state.media && hasView(tab)) {
          const playing = tab.state.media === 'playing';
          void playPause(tab.view.webContents, playing).catch(() => {});
          // Shown at once; the page's sound confirms it a moment later.
          tab.state.media = playing ? 'paused' : 'playing';
          this.emit();
        }
        break;
      case 'mute':
        tab.state.muted = !tab.state.muted;
        if (hasView(tab)) tab.view.webContents.setAudioMuted(tab.state.muted);
        this.emit();
        break;
      case 'close-others':
        for (const other of [...this.tabs])
          if (
            other !== tab &&
            other.state.workspaceId === tab.state.workspaceId &&
            !other.state.pinned
          )
            this.close(other.state.id);
        break;
      case 'menu':
        Menu.buildFromTemplate([
          {
            label: tab.state.pinned ? 'Unpin tab' : 'Pin tab',
            click: () => this.command({ type: 'pin', id: command.id }),
          },
          {
            label: 'Add to group',
            enabled: !tab.state.pinned,
            submenu: [
              { label: 'New group', click: () => this.group(tab) },
              ...this.groups
                .filter((g) => g.id !== tab.state.groupId)
                .map((g) => ({
                  label: g.name,
                  click: () => this.group(tab, g),
                })),
            ],
          },
          ...(tab.state.groupId
            ? [
                {
                  label: 'Remove from group',
                  click: () => {
                    tab.state.groupId = undefined;
                    this.emit();
                  },
                },
              ]
            : []),
          {
            label: 'Move to workspace',
            submenu: this.workspaces.map((w) => ({
              label: w.name,
              enabled: w.id !== tab.state.workspaceId,
              click: () =>
                this.workspace({
                  type: 'move-tab',
                  id: w.id,
                  tabId: command.id,
                }),
            })),
          },
          {
            label: 'Split beside current tab',
            enabled: command.id !== this.activeId,
            click: () => this.toggleSplit(command.id),
          },
          {
            label: 'Put tab to sleep',
            enabled: this.canSleep(tab),
            click: () => this.sleep(tab),
          },
          {
            label: 'Duplicate tab',
            click: () => this.command({ type: 'duplicate', id: command.id }),
          },
          {
            label: tab.state.muted ? 'Unmute tab' : 'Mute tab',
            click: () => this.command({ type: 'mute', id: command.id }),
          },
          {
            label: 'Move up',
            enabled: peerIndex > 0,
            click: () =>
              this.move(command.id, this.tabs.indexOf(peers[peerIndex - 1])),
          },
          {
            label: 'Move down',
            enabled: peerIndex < peers.length - 1,
            click: () =>
              this.move(command.id, this.tabs.indexOf(peers[peerIndex + 1])),
          },
          { type: 'separator' },
          {
            label: 'Close other tabs',
            enabled: this.tabs.length > 1,
            click: () => this.command({ type: 'close-others', id: command.id }),
          },
          { label: 'Close tab', click: () => this.close(command.id) },
        ]).popup({ window: this.win });
        break;
    }
  }
  askChat(input: string, image?: Uint8Array) {
    const command = chatCommand(input, image ? 'image' : undefined);
    if (!command) return false;
    if (command.prompt || image)
      sendChatPrompt(this.active.view.webContents, command, image);
    void this.navigate(command.url);
    return true;
  }
  async askChatAboutPage(input: string) {
    const page = this.active.view.webContents;
    const source = page.getURL();
    const asked = chatCommand(input, 'page');
    if (!asked || !isWebURL(source)) return false;
    const text = await readPage(page);
    if (
      text === null ||
      this.disposed ||
      page.isDestroyed() ||
      page.getURL() !== source ||
      this.active.view.webContents !== page
    )
      return false;
    const command = asked.prompt
      ? asked
      : chatCommand(
          (asked.gpt ? '/gpt' : '/claude') + ' Summarize this page.',
          'page',
        )!;
    const tab = this.create(command.url);
    sendChatPrompt(tab.view.webContents, command, undefined, text);
    return true;
  }
  async navigate(input: unknown) {
    const url = navigationURL(input);
    const tab = this.active;
    tab.state.url = url;
    tab.navigationURL = url;
    tab.state.error = null;
    this.emit();
    try {
      await tab.view.webContents.loadURL(url);
    } catch (cause) {
      if (
        !tab.view.webContents.isDestroyed() &&
        tab.navigationURL === url &&
        !navigationCancelled(cause)
      ) {
        tab.state.error =
          'This page could not be loaded. Check the address and your connection.';
        this.emit();
      }
    }
  }
  navigation(action: 'back' | 'forward' | 'reload') {
    const page = this.active.view.webContents;
    if (action === 'reload') {
      this.active.state.error = null;
      page.reload();
    } else if (action === 'back' && page.navigationHistory.canGoBack())
      page.navigationHistory.goBack();
    else if (action === 'forward' && page.navigationHistory.canGoForward())
      page.navigationHistory.goForward();
  }
  private topbar() {
    const settings = this.environment.settings();
    const inset =
      this.compact || this.htmlFullscreen
        ? 0
        : settings.contentInset
          ? CONTENT_INSET
          : 0;
    // The sidebar layout keeps every control in the sidebar, so pages start at the top.
    const top = settings.toolbarLayout === 'top' && !this.htmlFullscreen;
    const topbarVisible = top && (!settings.autoHideTopBar || this.topbarShown);
    return {
      topbarVisible,
      topInset: !top
        ? 0
        : topbarVisible
          ? TOP_BAR
          : Math.max(0, HOT_ZONE - inset),
    };
  }
  // Moves pages with the toolbar instead of jumping. The renderer eases
  // --topinset over the same duration and curve, so the chrome keeps pace.
  private slideTop(from: number) {
    clearInterval(this.slideTimer);
    const to = this.topbar().topInset;
    this.slidingTop = null;
    if (
      from === to ||
      this.environment.settings().visualMode === 'performance' ||
      systemPreferences.getAnimationSettings().prefersReducedMotion
    ) {
      this.layout();
      return;
    }
    const start = Date.now();
    const step = () => {
      const t = Math.min(1, (Date.now() - start) / TOPBAR_SLIDE);
      // Ease-out cubic, matching --ease-out in renderer/style.css.
      this.slidingTop =
        t < 1 ? Math.round(from + (to - from) * (1 - (1 - t) ** 3)) : null;
      if (t === 1) clearInterval(this.slideTimer);
      if (!this.disposed && !this.win.isDestroyed()) this.layout();
    };
    this.slideTimer = setInterval(step, 16);
    step();
  }
  // Shows the auto-hidden top bar for a few seconds, as when a download starts.
  revealTopbar(ms = 4000) {
    this.topbarHeldUntil = Date.now() + ms;
    this.updateSidebar({ topbar: true });
  }
  private stopSideSlide() {
    clearInterval(this.sideTimer);
    this.sideTimer = undefined;
    this.slidingSide = null;
  }
  // Native pages sit above the renderer, so move their bounds with the rail.
  // Never animate pointer resizing or send per-frame browser state over IPC.
  private slideSide(from: number) {
    this.stopSideSlide();
    const settings = this.environment.settings();
    const duration = SIDEBAR_SLIDE[settings.visualMode];
    const to = this.sidebar.expanded
      ? this.sidebar.width
      : settings.collapsedWidth;
    if (
      !duration ||
      from === to ||
      this.compact ||
      this.htmlFullscreen ||
      systemPreferences.getAnimationSettings().prefersReducedMotion
    )
      return;
    this.slidingSide = from;
    const start = performance.now();
    this.sideTimer = setInterval(() => {
      if (this.disposed || this.win.isDestroyed()) return this.stopSideSlide();
      const t = Math.min(1, (performance.now() - start) / duration);
      if (t === 1 || this.compact || this.htmlFullscreen) this.stopSideSlide();
      else this.slidingSide = Math.round(to + (from - to) * (1 - t) ** 3);
      this.layout();
    }, 16);
  }
  updateSidebar(update: SidebarUpdate) {
    if (update.topbar !== undefined) {
      const from = this.slidingTop ?? this.topbar().topInset;
      const changed = this.topbarShown !== update.topbar;
      this.topbarShown = update.topbar;
      update = { ...update };
      delete update.topbar;
      // The renderer and the cursor watcher can both ask to show it.
      if (changed) this.slideTop(from);
      if (!Object.keys(update).length) {
        if (changed) this.emit();
        return;
      }
    }
    if (this.environment.settings().lockCollapsed && !this.compact) {
      // Permanently collapsed: width changes are still allowed.
      if (update.pinned) update = { ...update, pinned: false };
      if (update.expanded) update = { ...update, expanded: false };
    }
    if (this.compact && update.pinned !== undefined) this.toggleCompact();
    if (this.compact && update.expanded !== undefined) {
      void this.peek(update.expanded);
      return;
    }
    const wasExpanded = this.sidebar.expanded;
    const from =
      this.slidingSide ??
      (wasExpanded
        ? this.sidebar.width
        : this.environment.settings().collapsedWidth);
    this.sidebar = { ...this.sidebar, ...update };
    if (update.pinned !== undefined) this.sidebar.expanded = update.pinned;
    if (this.sidebar.pinned) this.sidebar.expanded = true;
    if (wasExpanded !== this.sidebar.expanded) this.slideSide(from);
    else if (update.width !== undefined) this.stopSideSlide();
    this.layout();
    this.emit();
  }
  async openOverlay(
    kind: NonNullable<BrowserState['overlay']>,
    newTab = false,
  ) {
    this.environment.closeFind();
    // A brand-new tab has no painted page to preserve. Keep the native view
    // hidden from its first layout and skip a full-size blank capture.
    this.overlay = kind;
    if (newTab) this.create();
    const version = ++this.overlayVersion;
    const page = this.active.view.webContents;
    this.emit();
    let snapshot: string | null = null;
    try {
      // Settings lives in the shell, not its hidden native placeholder.
      if (!newTab && this.active.state.url !== SETTINGS_URL)
        snapshot = await this.pageBackdrop(page);
    } catch {
      /* A page may not have rendered yet. */
    }
    if (
      this.disposed ||
      this.win.isDestroyed() ||
      version !== this.overlayVersion
    )
      return;
    for (const tab of this.tabs) {
      if (!hasView(tab) || !tab.layout?.visible) continue;
      tab.view.setVisible(false);
      tab.layout.visible = false;
    }
    this.win.webContents.focus();
    this.win.webContents.send('drift:overlay', {
      kind,
      newTab,
      query:
        newTab || this.active.state.url === NEW_TAB_URL
          ? ''
          : this.active.state.url,
      snapshot,
      bounds: this.active.view.getBounds(),
    });
    this.emit();
  }
  private zoomPreview?: ReturnType<typeof setTimeout>;
  refreshMenuZoom() {
    if (this.overlay !== 'menu' || this.active.state.url === SETTINGS_URL)
      return;
    // The menu covers a captured page. Coalesce repeated keys and let Chromium
    // lay out the new viewport before replacing that image.
    clearTimeout(this.zoomPreview);
    const version = this.overlayVersion;
    this.zoomPreview = setTimeout(() => {
      if (
        !this.disposed &&
        version === this.overlayVersion &&
        this.overlay === 'menu'
      )
        void this.openOverlay('menu');
    }, 100);
  }
  closeOverlay() {
    clearTimeout(this.zoomPreview);
    ++this.overlayVersion;
    this.overlay = null;
    this.select(this.activeId);
    this.active.view.webContents.focus();
  }
  // A temporary image keeps the page visible while native views are hidden.
  // Avoid full-resolution PNG data on the IPC path for lightweight modes.
  private async pageBackdrop(page: WebContents) {
    const mode = this.environment.settings().visualMode;
    const image = await page.capturePage();
    if (mode === 'appearance' || image.isEmpty()) return image.toDataURL();
    const width = mode === 'performance' ? 960 : 1440;
    const scaled =
      image.getSize().width > width
        ? image.resize({ width, quality: 'good' })
        : image;
    return 'data:image/jpeg;base64,' + scaled.toJPEG(82).toString('base64');
  }
  applyResourceSettings() {
    if (this.environment.settings().visualMode === 'performance') {
      for (const tab of this.tabs) if (tab.details) tab.details.snapshot = null;
      this.limitAwake();
    }
  }
  refreshNewTabs() {
    for (const tab of this.tabs) {
      if (!hasView(tab) || tab.state.url !== NEW_TAB_URL) continue;
      // Coalesce changes to bookmarks and appearance in background pages.
      // Active pages still update immediately behind the bookmark dialog.
      if (
        tab.state.id === this.activeId ||
        this.split?.ids.includes(tab.state.id)
      )
        tab.view.webContents.reload();
      else tab.refreshHome = true;
    }
  }
  openSettings(start: BrowserState['settingsStart'] = 'general') {
    this.settingsStart = start;
    if (this.overlay) this.closeOverlay();
    const existing = this.tabs.find(
      (tab) =>
        tab.state.url === SETTINGS_URL &&
        tab.state.workspaceId === this.workspaceId,
    );
    if (existing) this.select(existing.state.id);
    else this.create(SETTINGS_URL);
  }
  workspace(command: WorkspaceCommand) {
    if (command.type !== 'save') this.dismissPreview();
    if (command.type === 'save') {
      const existing = this.workspaces.find((w) => w.id === command.id);
      if (command.id && !existing) throw new Error('Unknown workspace');
      if (!existing && this.workspaces.length >= 9)
        throw new Error('Up to nine workspaces are supported');
      const next = {
        id: existing?.id ?? randomUUID(),
        name: command.name.trim(),
        icon: command.icon.trim(),
        accent: command.accent,
      };
      if (existing) Object.assign(existing, next);
      else this.workspaces.push(next);
    } else {
      const workspace = this.workspaces.find((w) => w.id === command.id);
      if (!workspace) throw new Error('Unknown workspace');
      if (command.type === 'remove') {
        if (this.workspaces.length === 1)
          throw new Error('Keep at least one workspace');
        const fallback = this.workspaces.find((w) => w.id !== command.id)!;
        for (const tab of this.tabs)
          if (tab.state.workspaceId === command.id)
            tab.state.workspaceId = fallback.id;
        this.workspaces = this.workspaces.filter((w) => w !== workspace);
        if (this.workspaceId === command.id) this.workspaceId = fallback.id;
      } else if (command.type === 'move-tab') {
        const tab = this.tabs.find((t) => t.state.id === command.tabId);
        if (!tab) throw new Error('Unknown tab');
        tab.state.workspaceId = command.id;
        if (this.split?.ids.includes(tab.state.id)) this.split = null;
        if (tab.state.id === this.activeId) {
          const other = this.tabs.find(
            (t) => t.state.workspaceId === this.workspaceId,
          );
          if (other) this.select(other.state.id);
          else this.create();
        }
      } else {
        // Already there: keep the current tab and split.
        if (command.id === this.workspaceId) return;
        this.split = null;
        this.workspaceId = command.id;
        // Back to the tab last used in that workspace.
        const tab = this.tabs
          .filter(
            (t) => t.state.workspaceId === command.id && !t.previewSourceId,
          )
          .sort((a, b) => b.lastActive - a.lastActive)[0];
        if (tab) this.select(tab.state.id);
        else this.create();
      }
    }
    this.layout();
    this.emit();
  }
  toggleCompact() {
    this.stopSideSlide();
    this.compact = !this.compact;
    ++this.peekVersion;
    this.compactPreview = null;
    this.sidebar.expanded = this.compact ? false : this.sidebar.pinned;
    this.layout();
    this.emit();
  }
  private async peek(open: boolean) {
    const version = ++this.peekVersion;
    if (open && !this.sidebar.expanded && !this.overlay) {
      try {
        const frames = await Promise.all(
          this.tabs
            .filter((t): t is LiveTab => hasView(t) && t.view.getVisible())
            .map(async (t) => ({
              snapshot: await this.pageBackdrop(t.view.webContents),
              bounds: t.view.getBounds(),
            })),
        );
        if (version !== this.peekVersion || this.disposed || !this.compact)
          return;
        this.compactPreview = frames;
      } catch {
        return;
      }
    } else if (!open) this.compactPreview = null;
    this.sidebar.expanded = open;
    this.layout();
    this.emit();
  }
  private get preview() {
    return this.tabs.find(
      (tab): tab is LiveTab => !!tab.previewSourceId && hasView(tab),
    );
  }
  private updatePreviewControl(tab: LiveTab) {
    const settings = this.environment.settings();
    tab.view.webContents.send('drift:preview-control', {
      radius: cornerRadius(settings.radius),
      dark:
        settings.theme === 'dark' ||
        settings.theme === 'black' ||
        (settings.theme === 'system' && nativeTheme.shouldUseDarkColors),
      accent: settings.accent,
      zoom: tab.view.webContents.getZoomFactor(),
      visible: !this.htmlFullscreen,
    });
  }
  private dismissPreview() {
    clearTimeout(this.previewClosing?.timer);
    this.previewClosing = null;
    const preview = this.preview;
    if (!preview) return;
    if (this.activeId === preview.state.id) {
      this.environment.closeFind();
      this.activeId = preview.previewSourceId!;
      if (this.htmlFullscreen) {
        this.htmlFullscreen = false;
        this.win.setFullScreen(false);
      }
    }
    this.split = null;
    preview.unwire?.();
    this.tabs.splice(this.tabs.indexOf(preview), 1);
    this.win.contentView.removeChildView(preview.view);
    preview.view.webContents.close();
  }
  private openPreview(source: Tab, url: string) {
    const sourceId = source.previewSourceId ?? source.state.id;
    if (this.previewClosing) this.dismissPreview();
    const existing = this.preview;
    if (existing?.previewSourceId === sourceId) {
      this.select(existing.state.id);
      void this.navigate(url);
      return;
    }
    this.dismissPreview();
    this.select(sourceId);
    const preview = this.create(url, undefined, false, undefined, sourceId);
    this.split = {
      ids: [sourceId, preview.state.id],
      ratio: 0.5,
      preview: true,
    };
    this.layout();
    this.emit();
  }
  toggleSplit(id?: string) {
    if (this.preview) {
      this.dismissPreview();
      if (!id) {
        this.layout();
        this.emit();
        return;
      }
    }
    if (this.split && !id) this.split = null;
    else {
      const other = id
        ? this.tabs.find(
            (t) =>
              t.state.id === id && t.state.workspaceId === this.workspaceId,
          )
        : this.tabs.find(
            (t) =>
              t !== this.active && t.state.workspaceId === this.workspaceId,
          );
      if (!other || other.state.id === this.activeId) return;
      this.wake(other.state.id);
      this.split = { ids: [this.activeId, other.state.id], ratio: 0.5 };
    }
    this.layout();
    this.emit();
  }
  private animatePreviewClose(tab: LiveTab, reducedMotion: boolean) {
    if (this.previewClosing) return;
    if (
      reducedMotion ||
      systemPreferences.getAnimationSettings().prefersReducedMotion
    ) {
      this.close(tab.state.id);
      return;
    }
    this.previewClosing = {
      id: tab.state.id,
      timer: setTimeout(() => {
        if (this.preview === tab) this.close(tab.state.id);
      }, 300),
    };
    tab.view.webContents.send('drift:preview-close-animation', 180);
  }
  setSplitRatio(ratio: unknown) {
    if (
      typeof ratio !== 'number' ||
      !Number.isFinite(ratio) ||
      ratio < 0.2 ||
      ratio > 0.8
    )
      throw new Error('Invalid split ratio');
    if (this.split) this.split.ratio = ratio;
    this.layout();
    this.emit();
  }
  private canSleep(tab: Tab): tab is LiveTab {
    const page = tab.view?.webContents;
    return (
      !!page &&
      !page.isDestroyed() &&
      tab !== this.floating &&
      !tab.previewSourceId &&
      !tab.state.unloaded &&
      tab.state.id !== this.activeId &&
      !this.split?.ids.includes(tab.state.id) &&
      !tab.state.pinned &&
      !tab.state.audible &&
      !tab.state.loading &&
      !page.isDevToolsOpened()
    );
  }
  private sleep(tab: Tab) {
    if (!this.canSleep(tab)) return;
    tab.suspended = {
      tab: { ...tab.state },
      index: this.tabs.indexOf(tab),
      history: tab.view.webContents.navigationHistory.getAllEntries(),
      historyIndex: tab.view.webContents.navigationHistory.getActiveIndex(),
    };
    tab.state.unloaded = true;
    tab.state.media = undefined;
    this.win.contentView.removeChildView(tab.view);
    const pid = tab.view.webContents.getOSProcessId();
    tab.unwire?.();
    tab.unwire = undefined;
    tab.view.webContents.close();
    this.releaseView(tab);
    this.reapRenderer(pid);
    this.emit();
  }
  private releaseView(tab: Tab) {
    tab.view = undefined;
    tab.layout = undefined;
  }
  // A closed page's renderer can linger while the site keeps it busy, so end
  // it once no page or frame in any window still uses that process.
  private reapRenderer(pid: number) {
    if (!pid) return;
    setTimeout(() => {
      if (this.disposed) return;
      const used = webContents.getAllWebContents().some((page) => {
        try {
          return (
            !page.isDestroyed() &&
            (page.getOSProcessId() === pid ||
              page.mainFrame.framesInSubtree.some((f) => f.osProcessId === pid))
          );
        } catch {
          return false;
        }
      });
      if (used) return;
      if (app.getAppMetrics().some((m) => m.pid === pid && m.type === 'Tab'))
        try {
          process.kill(pid);
        } catch {
          /* Already gone. */
        }
    }, 5000).unref();
  }
  private sleepInactive() {
    if (this.disposed) return;
    // A page can be destroyed under a tab (it closed itself or its view went
    // away). Such a tab is treated as asleep, so selecting it loads it again.
    for (const tab of this.tabs) {
      const page = tab.view?.webContents;
      if (!tab.state.unloaded && (!page || page.isDestroyed())) {
        tab.state.unloaded = true;
        this.emit();
      }
    }
    if (this.tabs.length <= 1) return;
    // Under memory pressure, any background tab idle for a minute sleeps early.
    const { total, free } = process.getSystemMemoryInfo();
    const low = free / total < 0.15;
    const settings = this.environment.settings();
    // Otherwise tabs stay loaded, unless the user also wants the timer and limit.
    if (!low && settings.sleepOnlyWhenLowMemory) return;
    const minutes = low ? 1 : settings.unloadMinutes;
    const cutoff = Date.now() - minutes * 60000;
    for (const tab of this.tabs) if (tab.lastActive < cutoff) this.sleep(tab);
    this.limitAwake(low);
  }
  // Keeps at most maxAwakeTabs sleepable background tabs alive, least recently
  // used first to go. Loading tabs are skipped and caught on the next check.
  private limitAwake(lowMemory?: boolean) {
    if (this.disposed) return;
    const settings = this.environment.settings();
    const budget =
      settings.visualMode === 'performance' ? settings.performanceTabLimit : 0;
    // Selecting a tab and finishing a background load both reach here. Avoid
    // native memory queries and per-page DevTools checks below both limits.
    const overBudget = budget > 0 && this.tabs.length > budget;
    let regular = this.tabs.length > settings.maxAwakeTabs;
    if (regular && settings.sleepOnlyWhenLowMemory) {
      if (lowMemory === undefined) {
        const { total, free } = process.getSystemMemoryInfo();
        lowMemory = free / total < 0.15;
      }
      regular = lowMemory;
    }
    if (!regular && !overBudget) return;
    const awake = this.tabs
      .filter((tab) => this.canSleep(tab))
      .sort((a, b) => b.lastActive - a.lastActive);
    // The additional Performance budget applies only to untouched web pages.
    // Leave drafts, media, internal tools and any interacted-with page alone.
    let untouched = 0;
    for (const [index, tab] of awake.entries()) {
      if (regular && index >= settings.maxAwakeTabs) this.sleep(tab);
      else if (
        budget &&
        !tab.interacted &&
        !tab.state.media &&
        isWebURL(tab.state.url) &&
        ++untouched > budget
      )
        this.sleep(tab);
    }
  }
  private wake(id: string): Tab {
    const tab = this.tabs.find((t) => t.state.id === id)!;
    if (!tab.state.unloaded) return tab;
    const index = this.tabs.indexOf(tab);
    this.tabs.splice(index, 1);
    const replacement = this.create(
      tab.state.url,
      { ...tab.state },
      false,
      tab.suspended,
    );
    this.tabs.splice(this.tabs.indexOf(replacement), 1);
    this.tabs.splice(index, 0, replacement);
    replacement.details = tab.details;
    // Without its link a woken Essential is adopted again as a new one.
    replacement.essentialId = tab.essentialId;
    return replacement;
  }
  // Reads a live page's description and, if asked, its preview. A reading that
  // fails keeps the previous one.
  private async remember(tab: Tab, snapshot: boolean) {
    const page = tab.view?.webContents;
    if (
      !page ||
      tab.state.unloaded ||
      page.isDestroyed() ||
      !isWebURL(tab.state.url)
    )
      return;
    const url = tab.state.url;
    const pending = this.pendingCards.get(tab);
    if (pending?.url === url && (!snapshot || pending.snapshot))
      return pending.read;
    // Hover and tab switching can ask for the same native capture before
    // the first JPEG finishes. A navigation invalidates even a same-URL read.
    const read = Promise.all([
      readDescription(page),
      snapshot
        ? readSnapshot(
            page,
            this.environment.settings().visualMode === 'balance'
              ? tab.layout?.bounds
              : undefined,
            this.win,
          )
        : null,
    ]);
    this.pendingCards.set(tab, { url, snapshot, read });
    const [description, image] = await read;
    if (this.pendingCards.get(tab)?.read !== read) return;
    this.pendingCards.delete(tab);
    if (tab.state.url !== url || tab.state.unloaded || !this.tabs.includes(tab))
      return;
    if (image && this.environment.settings().visualMode === 'performance')
      return;
    const previous = tab.details?.url === url ? tab.details : undefined;
    tab.details = {
      url,
      description: description ?? previous?.description ?? '',
      snapshot: image ?? previous?.snapshot ?? null,
    };
    if (image) {
      const cached = this.tabs.filter((t) => t !== tab && t.details?.snapshot);
      if (cached.length >= 8) {
        cached.sort((a, b) => b.lastActive - a.lastActive);
        for (const old of cached.slice(7)) old.details!.snapshot = null;
      }
    }
  }
  // What the sidebar's hover card shows for a tab.
  async cardDetails(id: string): Promise<TabCardDetails | null> {
    const tab = this.tabs.find((t) => t.state.id === id);
    if (!tab) return null;
    // The current page is already on screen, so only other tabs get a preview.
    const active = tab.state.id === this.activeId;
    const previews = this.environment.settings().visualMode !== 'performance';
    if (!tab.details || (previews && !active && !tab.details.snapshot))
      await this.remember(tab, previews && !active);
    if (!this.tabs.includes(tab)) return null;
    const internal =
      tab.state.url === SETTINGS_URL
        ? 'Appearance, privacy, shortcuts and other Drift preferences.'
        : tab.state.url === NEW_TAB_URL
          ? 'Start page with search and your favourites.'
          : null;
    const details =
      tab.details?.url === tab.state.url ? tab.details : undefined;
    return {
      ...tab.state,
      description: internal ?? details?.description ?? '',
      snapshot:
        internal || active || !previews ? null : (details?.snapshot ?? null),
      active,
      lastActive: tab.lastActive,
    };
  }
  shortcut(input: Input): boolean {
    if (
      input.type === 'keyDown' &&
      input.key === 'Escape' &&
      input.control &&
      input.alt &&
      this.environment.stopPilot?.()
    )
      return true;
    if (
      input.type === 'keyDown' &&
      input.key === 'Escape' &&
      this.environment.findActive()
    ) {
      this.environment.closeFind();
      this.active.view.webContents.focus();
      return true;
    }
    if (
      input.type === 'keyDown' &&
      input.key === 'Escape' &&
      !this.overlay &&
      this.preview
    ) {
      this.dismissPreview();
      this.layout();
      this.emit();
      this.active.view.webContents.focus();
      return true;
    }
    if (input.type === 'keyDown') {
      const binding = shortcutAction(
        input,
        this.environment.settings().shortcuts,
      );
      if (PAGE_ACTIONS.includes(binding as PageAction)) {
        this.environment.pageAction(binding as PageAction);
        return true;
      }
      if (binding === 'show-settings') {
        void this.openSettings();
        return true;
      }
      if (binding === 'toggle-sidebar') {
        this.updateSidebar({ pinned: !this.sidebar.pinned });
        return true;
      }
      if (binding === 'devtools') {
        this.active.view.webContents.toggleDevTools();
        return true;
      }
      if (binding === 'compact') {
        this.toggleCompact();
        return true;
      }
      if (binding === 'split') {
        this.toggleSplit();
        return true;
      }
      if (binding === 'show-downloads') {
        void this.openOverlay('downloads');
        return true;
      }
      if (binding?.startsWith('workspace-')) {
        const workspace = this.workspaces[Number(binding.slice(10)) - 1];
        if (workspace) this.workspace({ type: 'select', id: workspace.id });
        return true;
      }
      const legacy: Record<string, [string, boolean]> = {
        'new-tab': ['t', false],
        'close-tab': ['w', false],
        'reopen-tab': ['t', true],
        'open-command': ['l', false],
        'next-tab': ['Tab', false],
        'previous-tab': ['Tab', true],
        'show-history': ['h', false],
        'show-bookmarks': ['b', true],
      };
      if (binding && legacy[binding]) {
        const [key, shift] = legacy[binding];
        input = {
          ...input,
          key,
          shift,
          control: true,
          meta: false,
          alt: false,
        };
      } else if (!binding) return false;
    }
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt)
      return false;
    const key = input.key.toLowerCase();
    if (key === 't') {
      if (input.shift) {
        if (this.overlay) this.closeOverlay();
        this.reopen();
        this.active.view.webContents.focus();
      } else void this.openOverlay('command', true);
    } else if (key === 'w' && !input.shift) {
      if (this.overlay) this.closeOverlay();
      this.close(this.activeId);
      this.active.view.webContents.focus();
    } else if (key === 'l' && !input.shift) void this.openOverlay('command');
    else if (key === 'h' && !input.shift) void this.openOverlay('history');
    else if (key === 'b' && input.shift) void this.openOverlay('bookmarks');
    else if (key === 'tab') {
      if (this.overlay) this.closeOverlay();
      const tabs = this.tabs.filter(
        (t) => !t.previewSourceId && t.state.workspaceId === this.workspaceId,
      );
      const index = tabs.findIndex(
        (tab) =>
          tab.state.id === (this.active.previewSourceId ?? this.activeId),
      );
      this.select(
        tabs[(index + (input.shift ? -1 : 1) + tabs.length) % tabs.length].state
          .id,
      );
      this.active.view.webContents.focus();
    } else return false;
    return true;
  }
  layout() {
    if (this.restoring || this.disposed) return;
    const [width, height] = this.win.getContentSize();
    const settings = this.environment.settings();
    this.syncCursorWatch(
      settings.toolbarLayout === 'top' &&
        settings.autoHideTopBar &&
        !this.htmlFullscreen,
    );
    const inset =
      this.compact || this.htmlFullscreen
        ? 0
        : settings.contentInset
          ? CONTENT_INSET
          : 0;
    const sidebar = this.htmlFullscreen
      ? 0
      : this.compact
        ? 6
        : (this.slidingSide ??
          (this.sidebar.expanded
            ? this.sidebar.width
            : settings.collapsedWidth));
    // Inset leaves a gap on every side of the page, including next to the sidebar.
    const x = (settings.sidebarPosition === 'left' ? sidebar : 0) + inset;
    const available = Math.max(0, width - sidebar - inset * 2);
    const split = this.htmlFullscreen ? null : this.split;
    const first = split ? Math.floor((available - 8) * split.ratio) : available;
    const findHeight = this.environment.findActive() ? 48 : 0;
    const top = this.slidingTop ?? this.topbar().topInset;
    const exposed =
      this.floating && this.floating.state.id === this.activeId && !split
        ? this.tabs.find(
            (t) =>
              t !== this.floating &&
              t.state.workspaceId === this.workspaceId &&
              hasView(t) &&
              t.state.url !== SETTINGS_URL,
          )
        : undefined;
    for (const tab of this.tabs) {
      if (!hasView(tab) || tab === this.floating) continue;
      const inPane = split
        ? split.ids.includes(tab.state.id)
        : tab === exposed || tab.state.id === this.activeId;
      if (inPane && tab.refreshHome) {
        tab.refreshHome = false;
        if (tab.state.url === NEW_TAB_URL) tab.view.webContents.reload();
      }
      // Give newly opened background pages a viewport once. Only resize
      // visible panes during toolbar slides and split-view drags.
      const previous = tab.layout;
      if (!inPane && previous) {
        if (previous.visible) {
          tab.view.setVisible(false);
          previous.visible = false;
        }
        continue;
      }
      const transparent =
        tab.state.url === NEW_TAB_URL || tab.state.url === SETTINGS_URL;
      if (previous?.transparent !== transparent)
        tab.view.setBackgroundColor(transparent ? '#00000000' : '#ffffff');
      const second = split?.ids[1] === tab.state.id;
      const splitToolbar = second && !split?.preview ? SPLIT_TOOLBAR_HEIGHT : 0;
      if (tab.previewSourceId) this.updatePreviewControl(tab);
      const bounds = {
        x: x + (second ? first + 8 : 0),
        y: top + inset + findHeight + splitToolbar,
        width: second ? available - first - 8 : first,
        height: Math.max(
          0,
          height - top - inset * 2 - findHeight - splitToolbar,
        ),
      };
      const last = previous?.bounds;
      if (
        !last ||
        last.x !== bounds.x ||
        last.y !== bounds.y ||
        last.width !== bounds.width ||
        last.height !== bounds.height
      )
        tab.view.setBounds(bounds);
      const radius =
        !this.compact && !this.htmlFullscreen && settings.contentInset
          ? cornerRadius(settings.radius)
          : 0;
      if (previous?.radius !== radius) tab.view.setBorderRadius(radius);
      const visible =
        !this.overlay &&
        tab.state.url !== SETTINGS_URL &&
        !this.compactPreview &&
        inPane;
      if ((previous?.visible ?? false) !== visible)
        tab.view.setVisible(visible);
      tab.layout = { bounds, transparent, radius, visible };
    }
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.zoomPreview);
    clearInterval(this.sleepTimer);
    clearInterval(this.cursorTimer);
    clearInterval(this.slideTimer);
    this.stopSideSlide();
    clearTimeout(this.previewClosing?.timer);
    for (const tab of this.tabs)
      if (
        hasView(tab) &&
        tab.view.webContents &&
        !tab.view.webContents.isDestroyed()
      )
        tab.view.webContents.close();
    this.tabs = [];
  }
}

// The host a person reads to tell sites apart (punycode, so look-alike
// letters show), or '' for pages that aren't web pages.
function siteName(url: string) {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed.host : '';
  } catch {
    return '';
  }
}

// Pauses every playing video and audio element in the page and its frames,
// or plays the paused one that had started. Runs as a user gesture so
// autoplay rules allow it. Elements a page never puts in its document
// can't be reached.
async function playPause(page: WebContents, playing: boolean) {
  if (page.isDestroyed()) return;
  const code = playing
    ? `(() => { for (const m of document.querySelectorAll('video, audio')) if (!m.paused) m.pause(); })()`
    : `(() => { const all = [...document.querySelectorAll('video, audio')].filter((m) => m.paused && m.currentTime > 0); const m = all.find((m) => !m.muted && !m.ended) ?? all.find((m) => !m.muted); if (!m) return false; void m.play().catch(() => {}); return true; })()`;
  for (const frame of page.mainFrame.framesInSubtree) {
    const done = await frame.executeJavaScript(code, true).catch(() => false);
    if (!playing && done === true) return;
  }
}

// Chrome's transient user activation: a real click or key press lets the
// page open one window within the next few seconds.
const ACTIVATION_MS = 5000;
function userActivation() {
  let at = 0;
  return {
    mouse(mouse: Electron.MouseInputEvent) {
      if (mouse.type === 'mouseDown' || mouse.type === 'mouseUp')
        at = Date.now();
    },
    key(input: Input) {
      if (input.type === 'keyDown') at = Date.now();
    },
    consume() {
      const active = Date.now() - at < ACTIVATION_MS;
      at = 0;
      return active;
    },
  };
}
