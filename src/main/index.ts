import {
  app,
  BrowserWindow,
  ipcMain,
  session,
  protocol,
  nativeTheme,
  screen,
  Menu,
} from 'electron';
import type { Point, Rectangle, WebContents } from 'electron';
import type Store from 'electron-store';
import path from 'node:path';
import { release } from 'node:os';
import { pathToFileURL } from 'node:url';
import { ACTIONS } from '../shared/browser';
import type { BrowserAction, BrowserState } from '../shared/browser';
import { TabManager, faviconData } from './tabs';
import { SiteIcons } from './site-icons';
import { DownloadPopup } from './download-popup';
import { PageNotice } from './page-notice';
import { askToRestore } from './restore-popup';
import type { FinishedDownload } from './download-popup';
import { Essentials } from './essentials';
import type { MovedTab } from './tabs';
import type { SavedSession } from './session';
import {
  parseSession,
  parseSidebar,
  parseTabCardAnchor,
  parseTabCommand,
} from './session';
import { TabCard } from './tab-card';
import { MediaCard } from './media-card';
import { BrowserLibrary, parseBookmark } from './library';
import { newTabResponse } from './new-tab';
import { isWebURL, NEW_TAB_URL, resolveInput } from '../shared/navigation';
import { PrivacyController, loadFilters, refreshFilters } from './privacy';
import { randomUUID } from 'node:crypto';
import { SettingsStore } from './settings';
import { DEFAULT_SETTINGS, searchTemplate, themeCSS } from '../shared/settings';
import { parseWorkspace, parseDownload } from '../shared/power';
import { Downloads } from './downloads';
import { PageTools, ZoomPreferences } from './page-tools';
import { PAGE_ACTIONS, parseFind } from '../shared/page-tools';
import type { PageAction } from '../shared/page-tools';
import { Extensions } from './extensions';
import { parseExtensionCommand } from '../shared/extensions';
import { pairedSidebar, snappedSidebar } from './window-layout';
import {
  detectBrowserSources,
  publicImportSource,
  readBrowserImport,
} from './browser-import';
import { parseBrowserImport } from '../shared/browser-import';
import type { BrowserImportResult } from '../shared/browser-import';
import { defaultBrowser } from './default-browser';
import { externalLink } from '../shared/external-links';
import { enableGoogleSignIn } from './google-signin';
import { startAutoUpdates, updateCommand } from './updates';
import { passwords } from './passwords';
import { parsePasswordCommand } from '../shared/passwords';
import { logExit, startExitLog } from './exit-log';
import { checkImage, lensUpload } from './lens';

app.setName('Drift');
app.enableSandbox();
enableGoogleSignIn();
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
// A second launch only hands its links to the running Drift.
else startExitLog();
app.commandLine.appendSwitch('test-third-party-cookie-phaseout');
// Big downloads fetch several parts of the file at once, where the server
// allows it. This helps when a server limits each connection, not when the
// internet connection itself is the limit.
app.commandLine.appendSwitch(
  'enable-features',
  [app.commandLine.getSwitchValue('enable-features'), 'ParallelDownloading']
    .filter(Boolean)
    .join(','),
);
// Chromium keeps a pre-started renderer ready for the next navigation; Drift
// trades that small speedup for one fewer idle process.
app.commandLine.appendSwitch(
  'disable-features',
  [
    app.commandLine.getSwitchValue('disable-features'),
    'SpareRendererForSitePerProcess',
  ]
    .filter(Boolean)
    .join(','),
);
// Electron has no FedCM prompt, so "Sign in with Google" buttons that use it
// do nothing. Without FedCM, Google's buttons open its sign-in pop-up instead.
app.commandLine.appendSwitch(
  'disable-blink-features',
  [app.commandLine.getSwitchValue('disable-blink-features'), 'FedCm']
    .filter(Boolean)
    .join(','),
);
protocol.registerSchemesAsPrivileged([
  { scheme: 'drift', privileges: { standard: true, secure: true } },
]);
// Windows 11 22H2+ supports acrylic; macOS always has vibrancy. Elsewhere the
// chrome paints its own frosted backdrop.
const nativeGlass =
  process.platform === 'darwin' ||
  (process.platform === 'win32' && Number(release().split('.')[2]) >= 22621);
const routes = new Map<
  string,
  Map<
    number,
    { url: string; fn: (...args: unknown[]) => unknown; count: number }
  >
>();
// Windows of one profile share history, settings and shields, so a second
// window never overwrites or switches off what the first one set up.
interface Profile {
  partition: string;
  privateWindow: boolean;
  library: BrowserLibrary;
  icons: SiteIcons;
  essentials: Essentials;
  settings: SettingsStore;
  zoom: ZoomPreferences;
  privacy: PrivacyController;
  extensions: Extensions | null;
  downloads: Downloads;
  windows: DriftWindow[];
  store: Store<{ session: unknown; windows: unknown }> | null;
  storageError: string | null;
  // Saved windows still to reopen, oldest first.
  restore: SavedSession[];
  // The last session, when startup opened a new tab instead; offered once.
  previous: SavedSession[];
  lastSaved: string;
}
// Set once the app is quitting, so windows closing on the way out stay in
// the saved session instead of being dropped one by one.
let quitting = false;
app.on('before-quit', () => {
  quitting = true;
});
// Every window of the profile, oldest first: the first under `session` (the
// format earlier versions read), the rest under `windows`.
function saveProfile(profile: Profile) {
  if (!profile.store || !profile.windows.length) return;
  const [first, ...rest] = profile.windows.map((handle) => handle.tabs.saved);
  const serialized = JSON.stringify([first, rest]);
  if (serialized === profile.lastSaved) return;
  try {
    // One write of the file, not one per key.
    profile.store.set({ session: first, windows: rest });
    profile.lastSaved = serialized;
    if (profile.storageError) {
      profile.storageError = null;
      for (const handle of profile.windows) handle.publish();
    }
  } catch (error) {
    console.error('Session save failed:', error);
    profile.storageError =
      'The session could not be saved. Check available disk space and file permissions.';
    for (const handle of profile.windows) handle.publish();
  }
}
interface DriftWindow {
  win: BrowserWindow;
  // Set once the window starts closing.
  closing?: boolean;
  tabs: TabManager;
  profile: Profile;
  publish: () => void;
  applySettings: () => Promise<void>;
  updatePosition: () => void;
  showDownload: (download: FinishedDownload) => void;
}
const windowHandles = new Set<DriftWindow>();
function updateWindowPositions() {
  for (const handle of windowHandles) handle.updatePosition();
}
const profiles = new Map<string, Promise<Profile>>();
function openProfile(privateWindow: boolean) {
  const partition = privateWindow
    ? `drift-private-${randomUUID()}`
    : 'persist:drift';
  let profile = profiles.get(partition);
  if (!profile) {
    profile = loadProfile(partition, privateWindow);
    profiles.set(partition, profile);
    profile.catch(() => profiles.delete(partition));
  }
  return profile;
}
async function loadProfile(partition: string, privateWindow: boolean) {
  let store: Store<{ session: unknown; windows: unknown }> | null = null;
  let storageError: string | null = null;
  const saved: SavedSession[] = [];
  try {
    if (!privateWindow) {
      const { default: ElectronStore } = await import('electron-store');
      store = new ElectronStore<{ session: unknown; windows: unknown }>({
        name: 'session',
      });
      const value = store.get('session');
      const first = parseSession(value);
      if (first) saved.push(first);
      const others = store.get('windows');
      if (first && Array.isArray(others))
        for (const other of others.slice(0, 20)) {
          const parsed = parseSession(other);
          if (parsed) saved.push(parsed);
        }
      if (value !== undefined && !first) {
        storageError =
          'The saved session could not be restored. The original file has been preserved.';
        store = null;
      }
    }
  } catch (error) {
    console.error('Session storage unavailable:', error);
    storageError = 'Session storage is unavailable. Changes will not be saved.';
  }
  const windows: DriftWindow[] = [];
  const publishAll = () => {
    for (const handle of windows) handle.publish();
  };
  const windowFor = (page: WebContents) =>
    windows.find((handle) => handle.tabs.owns(page)) ?? windows[0];
  // The UI only shows the library's save error, so only a change to that
  // republishes; history visits on every navigation don't.
  let libraryError: string | null = null;
  const library = new BrowserLibrary(() => {
    if (library.error === libraryError) return;
    libraryError = library.error;
    publishAll();
  });
  const settings = new SettingsStore();
  await settings.load(privateWindow);
  // Windows beyond the first only come back when the session is restored.
  // Not restored at startup, the last session is still offered once, from a
  // "Restore tabs?" popup in the first window.
  const previous = settings.value.startup === 'restore' ? [] : [...saved];
  if (settings.value.startup !== 'restore') saved.splice(1);
  const zoom = new ZoomPreferences();
  await zoom.load(privateWindow);
  if (!privateWindow) await library.load();
  const icons = new SiteIcons();
  if (!privateWindow) await icons.load();
  // Every window shows the same Essentials; a change in one reaches the rest.
  const essentials = new Essentials(() => {
    for (const handle of windows) handle.tabs.syncEssentials();
  });
  if (!privateWindow) await essentials.load();
  const pageSession = session.fromPartition(partition);
  // Bookmarks on the new tab page get their site's icon in the background,
  // once per site per run, so the page has it by the time it opens.
  const tried = new Set<string>();
  const learnIcons = () => {
    for (const { url } of library.data.bookmarks.slice(0, 8)) {
      if (!isWebURL(url) || icons.get(url)) continue;
      const origin = new URL(url).origin;
      if (tried.has(origin)) continue;
      tried.add(origin);
      void faviconData(
        { session: pageSession, isDestroyed: () => false },
        [],
        url,
      ).then((icon) => icon && icons.set(url, icon));
    }
  };
  learnIcons();
  const privacy = new PrivacyController(
    pageSession,
    (page) => windowFor(page).win,
    privateWindow,
    publishAll,
    (id) => {
      const handle = windows.find(
        (w) => w.tabs.active.view.webContents.id === id,
      );
      if (handle) void handle.tabs.openOverlay('shields');
    },
  );
  await privacy.load();
  if (!privateWindow) app.once('will-quit', () => privacy.dispose());
  // Private windows neither offer to save nor fill saved passwords.
  if (!privateWindow) {
    await passwords.load();
    passwords.enable(pageSession, (page) => {
      const handle = windowFor(page);
      return (
        handle && {
          win: handle.win,
          theme: () => ({
            css: themeCSS(settings.value, settings.dark),
            dark: settings.dark,
          }),
        }
      );
    });
  }
  // After shields, so the store and extensions load under the same rules.
  const focused = () =>
    windows.find((handle) => handle.win.isFocused()) ?? windows[0];
  const extensions = privateWindow
    ? null
    : new Extensions(
        pageSession,
        {
          open: (url, active, windowId) => {
            const handle =
              windows.find((w) => w.win.id === windowId) ?? focused();
            if (!handle) throw new Error('No window is open.');
            const tab = handle.tabs.create(url, undefined, active);
            if (active) handle.win.focus();
            return [tab.view.webContents, handle.win];
          },
          select: (page) => {
            const handle = windowFor(page);
            const id = handle?.tabs.idOf(page);
            if (id) handle.tabs.select(id);
          },
          close: (page) => {
            const handle = windowFor(page);
            const id = handle?.tabs.idOf(page);
            if (id) handle.tabs.close(id);
          },
          window: () => focused()?.win,
        },
        publishAll,
      );
  await extensions?.load();
  // Downloads belong to the profile, so closing one of its windows (or moving
  // a tab to another) never cancels a download in progress.
  const downloads = new Downloads(
    pageSession,
    (page) => windows.some((handle) => handle.tabs.owns(page)),
    publishAll,
    // A new download shows the auto-hidden top bar, where its button is.
    (page) =>
      windows.find((handle) => handle.tabs.owns(page))?.tabs.revealTopbar(),
    // A finished download pops up in the window it came from.
    (page, done) =>
      (
        windows.find((handle) => handle.tabs.owns(page)) ?? focused()
      )?.showDownload({
        name: done.name,
        size:
          done.total >= 1024 * 1024
            ? `${(done.total / 1024 / 1024).toFixed(1)} MB`
            : `${Math.max(1, Math.round(done.total / 1024))} KB`,
        file: () => downloads.file(done.id),
      }),
  );
  const claudeToken = randomUUID();
  if (pageSession.protocol.isProtocolHandled('drift'))
    pageSession.protocol.unhandle('drift');
  pageSession.protocol.handle('drift', async (request) => {
    // The new tab box posts a pasted image here with "/claude <prompt>".
    // Only Drift's own new tab page may: protocol handlers see no Origin, so
    // the post must carry the secret that only that page can read.
    if (request.method === 'POST' && request.url === 'drift://newtab/claude') {
      const tabs = focused()?.tabs;
      try {
        const form = await request.formData();
        if (
          form.get('token') !== claudeToken ||
          tabs?.active.view.webContents.getURL() !== NEW_TAB_URL
        )
          return new Response('Forbidden', { status: 403 });
        const file = form.get('encoded_image');
        const { image } = checkImage(
          file instanceof Blob
            ? new Uint8Array(await file.arrayBuffer())
            : null,
        );
        const text = form.get('q');
        if (typeof text === 'string') tabs.askClaude(text, image);
      } catch {
        return new Response('Bad request', { status: 400 });
      }
      // No content: the page stays while the tab heads to claude.ai.
      return new Response(null, { status: 204 });
    }
    return newTabResponse(
      request.url,
      library.data.bookmarks,
      settings.value,
      settings.dark,
      nativeGlass,
      (url) => {
        learnIcons();
        return icons.get(url);
      },
      claudeToken,
    );
  });
  return {
    partition,
    privateWindow,
    library,
    icons,
    essentials,
    settings,
    zoom,
    privacy,
    extensions,
    downloads,
    windows,
    store,
    storageError,
    restore: saved,
    previous,
    lastSaved: '',
  } satisfies Profile;
}
const inside = (bounds: Rectangle, point: Point) =>
  point.x >= bounds.x &&
  point.x < bounds.x + bounds.width &&
  point.y >= bounds.y &&
  point.y < bounds.y + bounds.height;
// A tab dropped outside its window moves, page and all, into the Drift window
// under the cursor, or into a new window opened there.
async function tearOff(source: DriftWindow, id: string) {
  const point = screen.getCursorScreenPoint();
  if (inside(source.win.getBounds(), point)) return;
  const target = source.profile.windows.find(
    (handle) =>
      handle !== source &&
      handle.win.isVisible() &&
      !handle.win.isMinimized() &&
      inside(handle.win.getBounds(), point),
  );
  const { width, height } = source.win.getNormalBounds();
  const area = screen.getDisplayNearestPoint(point).workArea;
  const bounds = {
    width,
    height,
    x: Math.max(area.x, Math.min(point.x - 120, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(point.y - 16, area.y + area.height - height)),
  };
  const only = source.tabs.state.tabs.length === 1;
  // The only tab carries its window with it, as in other browsers.
  if (only && !target) {
    if (source.win.isMaximized()) source.win.unmaximize();
    source.win.setBounds(bounds);
    return;
  }
  const moved = source.tabs.detach(id);
  if (only && target) {
    target.tabs.adopt(moved);
    target.win.focus();
    // Hand the saved session to the window that now holds the tab.
    const windows = source.profile.windows;
    windows.push(...windows.splice(windows.indexOf(source), 1));
    logExit('window closed after its last tab moved to another window');
    source.win.close();
    return;
  }
  if (target) {
    target.tabs.adopt(moved);
    target.win.focus();
    return;
  }
  try {
    await createWindow({ profile: source.profile, adopt: moved, bounds });
  } catch (error) {
    console.error('Could not open a window for the tab:', error);
    if (!source.win.isDestroyed()) source.tabs.adopt(moved);
    else moved.tab.view.webContents.close();
  }
}
async function createWindow(
  options: {
    privateWindow?: boolean;
    profile?: Profile;
    adopt?: MovedTab;
    bounds?: Rectangle;
    // A saved window to reopen as it was, whatever the startup setting.
    session?: SavedSession;
  } = {},
) {
  const devURL = !app.isPackaged ? process.env.DRIFT_DEV_URL : undefined;
  if (devURL && devURL !== 'http://127.0.0.1:5173')
    throw new Error('Invalid development origin.');
  const uiURL =
    devURL ??
    pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
  const profile =
    options.profile ?? (await openProfile(options.privateWindow ?? false));
  const {
    library,
    settings,
    privacy,
    extensions,
    partition,
    privateWindow,
    zoom,
  } = profile;
  // Each saved window is reopened once, at startup.
  const saved = options.adopt ? null : (profile.restore.shift() ?? null);
  // One in-memory chrome session serves every private window; it holds no
  // page data, and Electron never frees a session once made.
  const chromeSession = privateWindow
    ? session.fromPartition('drift-private-chrome')
    : session.defaultSession;
  chromeSession.setPermissionRequestHandler((_page, _permission, callback) =>
    callback(false),
  );
  chromeSession.setPermissionCheckHandler(() => false);
  const win = new BrowserWindow({
    ...(options.bounds ?? { width: 1320, height: 860 }),
    minWidth: 640,
    minHeight: 440,
    frame: false,
    show: false,
    backgroundColor: nativeGlass ? '#00000000' : '#eef0f5',
    icon: path.join(__dirname, '../../assets/icon/icon.png'),
    webPreferences: {
      session: chromeSession,
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  const chromeId = win.webContents.id;
  let ready = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let automaticSide: 'left' | 'right' | undefined;
  const windowSettings = () =>
    automaticSide
      ? { ...settings.value, sidebarPosition: automaticSide }
      : settings.value;
  const state = (): BrowserState => ({
    ...tabs.state,
    storageError:
      profile.storageError ||
      library.error ||
      settings.error ||
      pageTools.error ||
      zoom.error,
    settings: settings.value,
    sidebarPosition: windowSettings().sidebarPosition,
    dark: settings.dark,
    find: pageTools.find,
    zoomPercent: Math.round(tabs.active.view.webContents.getZoomFactor() * 100),
    extensions: extensions?.state ?? null,
  });
  // A tab change often fires several updates in one go; the UI gets one
  // with the latest state. Waiting longer (a frame) made drags land on stale
  // positions.
  let publishTimer: ReturnType<typeof setTimeout> | null = null;
  const publish = () => {
    publishTimer ??= setTimeout(publishNow, 0);
  };
  const publishNow = () => {
    publishTimer = null;
    // The hover card goes with dialogs and with the tab it describes.
    if (
      card.tabId &&
      (tabs.state.overlay ||
        tabs.state.htmlFullscreen ||
        !tabs.state.tabs.some((t) => t.id === card.tabId))
    )
      card.hide();
    if (ready && !win.isDestroyed())
      win.webContents.send('drift:state', state());
  };
  const save = () => saveProfile(profile);
  const pageTools: PageTools = new PageTools(
    win,
    () => tabs.active.view.webContents,
    (url) => tabs.create(url),
    () => {
      if (ready) {
        tabs.layout();
        publish();
      }
    },
    zoom,
    (text) =>
      void pageNotice.show({ text }, tabs.active.view.getBounds(), {
        css: themeCSS(windowSettings(), settings.dark),
        dark: settings.dark,
      }),
  );
  if (extensions)
    pageTools.extraItems = (page, params) => extensions.menuItems(page, params);
  let extensionTab: WebContents | null = null;
  const pageNotice = new PageNotice(win);
  const tabs: TabManager = new TabManager(
    win,
    () => {
      // Extensions hear about tab switches from here, the one place every
      // selection passes through.
      const page = tabs.active.view.webContents;
      if (extensions && page !== extensionTab) {
        extensionTab = page;
        extensions.activate(page);
      }
      publish();
      if (ready) {
        clearTimeout(timer);
        timer = setTimeout(save, 250);
      }
    },
    (url, title, increment) => library.visit(url, title, increment),
    {
      partition,
      privateWindow,
      track: (page, adopted) => {
        // Shields are shared by the profile and already follow a moved page.
        if (!adopted) privacy.track(page);
        const detach = pageTools.attach(page);
        const untrack = extensions?.track(page, win);
        return () => {
          detach();
          untrack?.();
        };
      },
      settings: windowSettings,
      notice: (notice) =>
        void pageNotice.show(notice, tabs.active.view.getBounds(), {
          css: themeCSS(windowSettings(), settings.dark),
          dark: settings.dark,
        }),
      closeFind: () => pageTools.closeFind(),
      findActive: () => pageTools.find !== null,
      pageAction: (action) => runPageAction(action),
      icons: profile.icons,
      essentials: profile.essentials,
    },
  );
  const downloadPopup = new DownloadPopup(win);
  const card = new TabCard(
    win,
    partition,
    () => ({
      css: themeCSS(settings.value, settings.dark, nativeGlass),
      dark: settings.dark,
    }),
    () => windowSettings().sidebarPosition,
  );
  const mediaCard = new MediaCard(
    win,
    () => ({
      css: themeCSS(settings.value, settings.dark, nativeGlass),
      dark: settings.dark,
    }),
    () => windowSettings().sidebarPosition,
    {
      tab: (id) => tabs.state.tabs.find((t) => t.id === id) ?? null,
      page: (id) => tabs.mediaPage(id),
      toggle: (id) => tabs.command({ type: 'play-pause', id }),
    },
  );
  if (options.adopt) tabs.adopt(options.adopt);
  else
    tabs.restore(
      options.session ?? (settings.value.startup === 'restore' ? saved : null),
    );
  tabs.syncEssentials();
  function runPageAction(action: PageAction) {
    if (
      tabs.state.overlay &&
      !(
        ['settings', 'menu'].includes(tabs.state.overlay) &&
        action.startsWith('zoom-')
      )
    )
      tabs.closeOverlay();
    pageTools.action(action);
  }
  if (saved)
    settings.value.expandedWidth =
      saved.sidebar.width === 224
        ? DEFAULT_SETTINGS.expandedWidth
        : saved.sidebar.width;
  const downloads = profile.downloads;
  let cssKey: string | null = null;
  const applySettings = async () => {
    // Web pages (prefers-color-scheme), scrollbars and native menus follow the
    // Drift theme too. Changing it fires 'updated', which lands back here once.
    // Black is a dark theme as far as pages and native UI are concerned.
    const source =
      settings.value.theme === 'black' ? 'dark' : settings.value.theme;
    if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
    const black = settings.value.theme === 'black';
    const glass = nativeGlass && settings.value.glassEffect;
    if (process.platform === 'win32' && nativeGlass)
      win.setBackgroundMaterial(glass ? 'acrylic' : 'none');
    if (process.platform === 'darwin')
      win.setVibrancy(glass ? 'under-window' : null);
    win.setBackgroundColor(
      glass
        ? '#00000000'
        : black
          ? '#000000'
          : settings.dark
            ? '#15161b'
            : '#eef0f5',
    );
    win.contentView.setBackgroundColor('#00000000');
    tabs.updateSidebar({
      width: settings.value.expandedWidth,
      ...(settings.value.lockCollapsed && { pinned: false, expanded: false }),
    });
    tabs.layout();
    const next = await win.webContents.insertCSS(
      themeCSS(settings.value, settings.dark, nativeGlass) +
        '\n' +
        settings.value.customCSS,
    );
    if (cssKey) await win.webContents.removeInsertedCSS(cssKey);
    cssKey = next;
    tabs.refreshNewTabs();
    publish();
  };
  const applyEverywhere = () =>
    Promise.all(profile.windows.map((handle) => handle.applySettings()));
  const updatePosition = () => {
    const visible = (window: BrowserWindow) =>
      !window.isDestroyed() && window.isVisible() && !window.isMinimized();
    const display = screen.getDisplayMatching(win.getBounds()).id;
    const peers = [...windowHandles]
      .filter(
        (handle) =>
          handle.win !== win &&
          visible(handle.win) &&
          screen.getDisplayMatching(handle.win.getBounds()).id === display,
      )
      .map((handle) => handle.win.getBounds());
    // Beside another Drift window, or snapped beside any other app.
    const next = visible(win)
      ? (pairedSidebar(win.getBounds(), peers) ??
        (win.isMaximized() || win.isFullScreen()
          ? undefined
          : snappedSidebar(
              win.getBounds(),
              screen.getDisplayMatching(win.getBounds()).workArea,
              process.platform === 'win32' && win.isSnapped(),
            )))
      : undefined;
    if (next === automaticSide) return;
    automaticSide = next;
    card.hide();
    tabs.layout();
    publish();
  };
  const current: DriftWindow = {
    win,
    tabs,
    profile,
    publish,
    applySettings,
    updatePosition,
    showDownload: (download) => {
      // An open downloads panel already shows it.
      if (tabs.state.overlay === 'downloads') return;
      // The top bar comes into view first, so the card can point at its button.
      tabs.revealTopbar(9000);
      setTimeout(() => {
        if (win.isDestroyed()) return;
        void win.webContents
          .executeJavaScript(
            `(() => { const r = document.querySelector('.downloads-button')?.getBoundingClientRect(); return r && r.width && r.bottom > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`,
          )
          .catch(() => null)
          .then((anchor) =>
            downloadPopup.show(
              {
                ...download,
                open: /\.pdf$/i.test(download.name)
                  ? () => tabs.create(download.file())
                  : undefined,
              },
              anchor,
              tabs.active.view.getBounds(),
              {
                css: themeCSS(windowSettings(), settings.dark),
                dark: settings.dark,
              },
            ),
          );
      }, 300);
    },
  };
  profile.windows.push(current);
  windowHandles.add(current);
  const systemTheme = () => {
    void applySettings();
  };
  nativeTheme.on('updated', systemTheme);
  const handle = (
    channel: string,
    count: number,
    callback: (...args: unknown[]) => unknown,
  ) => {
    if (!routes.has(channel)) {
      routes.set(channel, new Map());
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        const entry = routes.get(channel)?.get(event.sender.id);
        if (
          !entry ||
          event.senderFrame !== event.sender.mainFrame ||
          (event.senderFrame.url !== entry.url &&
            event.senderFrame.url !== `${entry.url}/`)
        )
          throw new Error('Unauthorized IPC sender.');
        if (args.length !== entry.count) throw new Error('Invalid arguments.');
        return entry.fn(...args);
      });
    }
    routes.get(channel)!.set(chromeId, {
      url: uiURL,
      count,
      fn: (...args) => callback(...args),
    });
  };
  handle('drift:state', 0, state);
  handle('drift:default-browser', 1, defaultBrowser);
  handle('drift:update', 1, updateCommand);
  handle('drift:find', 1, (input) => pageTools.findCommand(parseFind(input)));
  handle('drift:workspace', 1, (input) =>
    tabs.workspace(parseWorkspace(input)),
  );
  handle('drift:split-ratio', 1, (input) => tabs.setSplitRatio(input));
  handle('drift:downloads', 0, () => downloads.state);
  handle('drift:download', 1, async (input) => {
    const command = parseDownload(input);
    // A downloaded PDF opens in a new tab; navigationURL lets no other file in.
    if (command.type === 'open') {
      tabs.closeOverlay();
      tabs.create(downloads.file(command.id));
      return;
    }
    if (command.type !== 'drag') return downloads.command(command);
    // A real file drag, so it drops into other apps or onto a page. The page
    // shows again first, since the downloads panel covers it.
    const file = downloads.file(command.id);
    tabs.closeOverlay();
    win.webContents.startDrag({ file, icon: await app.getFileIcon(file) });
  });
  handle('drift:navigate', 1, (input) => {
    if (typeof input === 'string' && tabs.askClaude(input))
      return tabs.closeOverlay();
    const url = resolveInput(input, searchTemplate(settings.value));
    tabs.closeOverlay();
    return tabs.navigate(url);
  });
  handle('drift:close-overlay', 0, () => tabs.closeOverlay());
  // The image reaches Google only here, when the user presses Enter.
  // A pasted image and "/claude <prompt>" from the command bar.
  handle('drift:claude', 2, (image, text) => {
    const { image: bytes } = checkImage(image);
    if (typeof text !== 'string' || !tabs.askClaude(text, bytes))
      throw new Error('Type /claude and a question.');
    tabs.closeOverlay();
  });
  // "/claude <question>" about the open page, from the command bar.
  handle('drift:claude-page', 1, async (text) => {
    if (typeof text !== 'string' || !(await tabs.askClaudeAboutPage(text)))
      throw new Error('This page cannot be sent to Claude.');
    tabs.closeOverlay();
  });
  handle('drift:lens', 2, (image, text) => {
    const { url, options } = lensUpload(image, text);
    tabs.closeOverlay();
    tabs.create(url, undefined, true, undefined, false, undefined, options);
  });
  handle('drift:library', 0, () => library.data);
  handle('drift:bookmark-id', 1, (url) =>
    typeof url === 'string'
      ? (library.data.bookmarks.find((b) => b.url === url)?.id ?? null)
      : null,
  );
  handle('drift:bookmark', 1, (input) => {
    library.bookmark(parseBookmark(input));
    for (const other of profile.windows) other.tabs.refreshNewTabs();
  });
  // Site icons record visited sites too, so they go with history.
  handle('drift:clear-history', 0, () => {
    library.clearHistory();
    profile.icons.clear();
  });
  handle('drift:extension', 1, async (input) => {
    if (!extensions) throw new Error('Extensions are off in private windows.');
    const command = parseExtensionCommand(input);
    // Opening a tab leaves the panel; removing asks over it.
    if (command.type === 'store' || command.type === 'options')
      tabs.closeOverlay();
    await extensions.command(command);
  });
  handle('drift:passwords', 1, (input) =>
    passwords.command(parsePasswordCommand(input)),
  );
  handle('drift:settings', 1, async (input) => {
    settings.set(input);
    await applyEverywhere();
  });
  const importRoots = {
    local:
      process.env.LOCALAPPDATA ??
      path.join(app.getPath('home'), 'AppData/Local'),
    roaming: process.env.APPDATA ?? app.getPath('appData'),
  };
  handle('drift:detect-browsers', 0, async () => {
    if (privateWindow) return [];
    return (await detectBrowserSources(importRoots)).map(publicImportSource);
  });
  handle('drift:import-browser', 1, async (input) => {
    if (privateWindow)
      throw new Error('Browser imports are available in regular windows.');
    const request = parseBrowserImport(input);
    const prepared = await readBrowserImport(importRoots, request);
    const result: BrowserImportResult = {
      bookmarksAdded: 0,
      bookmarksSkipped: 0,
      preferences: [],
      warnings: prepared.warnings,
      extensionsAdded: 0,
    };
    if (request.bookmarks && prepared.bookmarks.length)
      try {
        const merged = library.importBookmarks(prepared.bookmarks);
        result.bookmarksAdded = merged.added;
        result.bookmarksSkipped = merged.skipped;
        for (const handle of profile.windows) handle.tabs.refreshNewTabs();
      } catch {
        result.warnings.push(
          'Bookmarks could not be saved in Drift; existing bookmarks were kept.',
        );
      }
    if (request.preferences && Object.keys(prepared.preferences).length)
      try {
        if (settings.error) throw new Error('Settings storage unavailable.');
        settings.set({ ...settings.value, ...prepared.preferences });
        result.preferences = Object.keys(prepared.preferences).filter(
          (key) => key !== 'customSearch',
        );
        await applyEverywhere();
      } catch {
        result.warnings.push('Imported preferences could not be saved.');
      }
    for (const extension of prepared.extensions)
      try {
        if (!extensions) throw new Error('Extensions unavailable.');
        if (await extensions.importFromStore(extension.id, win, extension.name))
          result.extensionsAdded++;
        else
          result.warnings.push(
            `${extension.name}: already installed or installation cancelled.`,
          );
      } catch {
        result.warnings.push(
          `${extension.name}: could not be installed from the Chrome Web Store.`,
        );
      }
    return result;
  });
  handle('drift:settings-file', 1, async (mode) => {
    if (!['import', 'export', 'wallpaper'].includes(String(mode)))
      throw new Error('Invalid settings file action');
    await settings.transfer(win, mode as 'import' | 'export' | 'wallpaper');
    await applyEverywhere();
  });
  handle('drift:shields', 0, () =>
    privacy.state(tabs.active.view.webContents.id, tabs.active.state.url),
  );
  handle('drift:privacy', 1, async (input) => {
    if (
      input &&
      typeof input === 'object' &&
      (input as { type?: unknown }).type === 'update-filters'
    ) {
      if (Object.keys(input).some((key) => key !== 'type'))
        throw new Error('Invalid privacy command');
      await refreshFilters();
      for (const handle of windowHandles) handle.publish();
      tabs.active.view.webContents.reload();
      return;
    }
    const url = privacy.command(
      input,
      tabs.active.view.webContents.id,
      tabs.active.state.url,
    );
    if (url) {
      tabs.closeOverlay();
      return tabs.navigate(url);
    }
    if ((input as { type: string }).type === 'site')
      tabs.active.view.webContents.reload();
  });
  handle('drift:tab-card', 1, (input) => {
    const anchor = parseTabCardAnchor(input);
    if (!anchor || tabs.state.overlay || !win.isFocused()) card.hide();
    else void card.show(anchor, () => tabs.cardDetails(anchor.id));
  });
  // The now-playing controls beside the sidebar's disc; null when the pointer
  // leaves it.
  handle('drift:media-card', 1, (input) => {
    if (input === null) return mediaCard.leave();
    const anchor = parseTabCardAnchor(input);
    if (!anchor || tabs.state.overlay || !win.isFocused()) mediaCard.hide();
    else {
      card.hide();
      void mediaCard.show(anchor);
    }
  });
  handle('drift:tab', 1, (input) => {
    const command = parseTabCommand(input);
    card.hide();
    if (command.type === 'detach') return tearOff(current, command.id);
    tabs.command(command);
  });
  handle('drift:sidebar', 1, (input) => {
    const update = parseSidebar(input);
    if (update.width !== undefined)
      settings.set({ ...settings.value, expandedWidth: update.width });
    tabs.updateSidebar(update);
  });
  handle('drift:action', 1, (input) => {
    if (!ACTIONS.includes(input as BrowserAction))
      throw new Error('Invalid action.');
    if (PAGE_ACTIONS.includes(input as PageAction))
      return runPageAction(input as PageAction);
    switch (input as BrowserAction) {
      case 'back':
      case 'forward':
      case 'reload':
        tabs.navigation(input as 'back' | 'forward' | 'reload');
        break;
      case 'minimize':
        win.minimize();
        break;
      case 'maximize':
        if (win.isMaximized()) win.unmaximize();
        else win.maximize();
        break;
      case 'close':
        logExit('window closed from Drift (close button, menu or shortcut)');
        win.close();
        break;
      case 'new-tab':
        return tabs.openOverlay('command', true);
      case 'new-window':
        tabs.closeOverlay();
        return createWindow({ profile });
      case 'show-menu':
        if (tabs.state.overlay === 'menu') return tabs.closeOverlay();
        return tabs.openOverlay('menu');
      case 'open-command':
        return tabs.openOverlay('command');
      case 'show-history':
        return tabs.openOverlay('history');
      case 'show-bookmarks':
        return tabs.openOverlay('bookmarks');
      case 'show-shields':
        return tabs.openOverlay('shields');
      case 'private-window':
        return createWindow({ privateWindow: true });
      case 'show-settings':
        return tabs.openSettings();
      case 'show-workspaces':
        return tabs.openOverlay('workspaces');
      case 'show-downloads':
        return tabs.openOverlay('downloads');
      case 'show-extensions':
        return tabs.openOverlay('extensions');
      case 'compact':
        tabs.toggleCompact();
        break;
      case 'split':
        tabs.toggleSplit();
        break;
      case 'reopen-tab':
        tabs.reopen();
        break;
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('before-input-event', (event, input) => {
    if (tabs.shortcut(input)) event.preventDefault();
  });
  win.on('resize', () => {
    card.hide();
    mediaCard.hide();
    updateWindowPositions();
    tabs.layout();
  });
  win.on('move', updateWindowPositions);
  win.on('show', updateWindowPositions);
  win.on('hide', updateWindowPositions);
  win.on('minimize', updateWindowPositions);
  win.on('restore', updateWindowPositions);
  win.on('maximize', updateWindowPositions);
  win.on('unmaximize', updateWindowPositions);
  win.on('blur', () => {
    card.hide();
    mediaCard.hide();
  });
  win.on('maximize', publish);
  win.on('unmaximize', publish);
  let clearing = false;
  let clearedStore: Profile['store'] = null;
  const clearOnExit = () => privateWindow || privacy.configuration.clearOnExit;
  // History, icons, open tabs and per-site zoom; cookies and storage follow
  // through privacy.clear().
  const clearBrowsingData = () => {
    library.clearHistory();
    library.flush();
    profile.icons.clear();
    try {
      clearedStore = profile.store;
      profile.store?.delete('session');
      profile.store?.delete('windows');
      // Kept off until this window is gone, so its last save cannot undo it.
      profile.store = null;
      zoom.values = {};
      zoom.store?.delete('zoom');
    } catch (error) {
      console.error('Could not clear the saved session:', error);
    }
  };
  win.on('close', (event) => {
    clearTimeout(timer);
    save();
    current.closing = true;
    // Shared profile data is flushed and cleared with the profile's last
    // window. Quitting sends close to every window before any is gone, so
    // windows already closing don't count.
    if (profile.windows.some((w) => w !== current && !w.closing)) return;
    library.flush();
    profile.icons.flush();
    if (clearOnExit() && !clearing) {
      event.preventDefault();
      clearing = true;
      clearBrowsingData();
      void privacy.clear().finally(() => win.close());
    }
  });
  // Windows asks apps to close when it shuts down, restarts, signs out or
  // updates (Restart Manager).
  win.on('query-session-end', (event) =>
    logExit(
      `Windows asked to close: ${event.reasons.join(', ') || 'shutdown'}`,
    ),
  );
  // Windows ends the process without a close event, so save (or clear) now.
  win.on('session-end', (event) => {
    logExit(
      `Windows closed the window: ${event.reasons.join(', ') || 'shutdown'}`,
    );
    clearTimeout(timer);
    save();
    library.flush();
    profile.icons.flush();
    if (clearOnExit() && !clearing) {
      clearing = true;
      clearBrowsingData();
      void privacy.clear();
    }
  });
  win.webContents.on('render-process-gone', (_event, details) =>
    logExit(`window interface gone: ${details.reason}`),
  );
  win.on('closed', () => {
    logExit(`window closed, ${BrowserWindow.getAllWindows().length} left`);
    ready = false;
    windowHandles.delete(current);
    updateWindowPositions();
    clearTimeout(timer);
    profile.windows.splice(profile.windows.indexOf(current), 1);
    // A window the user closes leaves the session; one closed by quitting stays.
    if (!quitting) saveProfile(profile);
    if (clearedStore) profile.store = clearedStore;
    for (const entries of routes.values()) entries.delete(chromeId);
    if (publishTimer) clearTimeout(publishTimer);
    card.dispose();
    mediaCard.dispose();
    nativeTheme.removeListener('updated', systemTheme);
    tabs.dispose();
    // The regular session keeps its extension API until the app exits.
    if (!profile.windows.length && privateWindow) {
      downloads.dispose();
      privacy.dispose();
      profiles.delete(partition);
    }
  });
  await win.loadURL(uiURL);
  ready = true;
  await applySettings();
  publish();
  save();
  win.show();
  // Offered once, by the first window, and only if there is something to
  // bring back besides Essentials and blank new tabs.
  const previous = profile.previous.splice(0);
  const count = previous.reduce(
    (sum, session) =>
      sum +
      session.tabs.filter(
        (t) => !profile.essentials.covers(t) && t.url !== NEW_TAB_URL,
      ).length,
    0,
  );
  if (count) void offerRestore(previous, count);
  // Runs apart from startup, so links Drift was opened with are not held up.
  async function offerRestore(previous: SavedSession[], count: number) {
    // The first page settles before the card appears over it.
    await new Promise((resolve) => setTimeout(resolve, 600));
    if (win.isDestroyed()) return;
    const restore = await askToRestore(
      win,
      `${count} ${count === 1 ? 'tab' : 'tabs'}${
        previous.length > 1 ? ` in ${previous.length} windows` : ''
      } from last time.`,
      tabs.active.view.getBounds(),
      { css: themeCSS(windowSettings(), settings.dark), dark: settings.dark },
    );
    if (!restore || win.isDestroyed()) return;
    tabs.restoreSaved(previous[0]);
    for (const session of previous.slice(1))
      await createWindow({ profile, session });
  }
}
let linksReady = false;
let openingLinks = false;
const firstLink = externalLink(process.argv);
const pendingLinks: string[] = firstLink ? [firstLink] : [];
async function openPendingLinks() {
  if (!linksReady || openingLinks) return;
  openingLinks = true;
  try {
    while (pendingLinks.length) {
      const url = pendingLinks.shift()!;
      let target =
        [...windowHandles].find(
          (handle) => !handle.profile.privateWindow && handle.win.isFocused(),
        ) ?? [...windowHandles].find((handle) => !handle.profile.privateWindow);
      if (!target) {
        await createWindow();
        target = [...windowHandles].find(
          (handle) => !handle.profile.privateWindow,
        )!;
      }
      if (target.tabs.state.overlay) target.tabs.closeOverlay();
      target.tabs.create(url);
      if (target.win.isMinimized()) target.win.restore();
      target.win.show();
      target.win.focus();
    }
  } finally {
    openingLinks = false;
  }
}
app.on('second-instance', (_event, argv) => {
  const url = externalLink(argv);
  if (url && pendingLinks.length < 32) pendingLinks.push(url);
  void openPendingLinks().catch(console.error);
  if (!url) {
    const win = BrowserWindow.getAllWindows()[0];
    if (win?.isMinimized()) win.restore();
    win?.focus();
  }
});
if (primaryInstance)
  void app
    .whenReady()
    .then(async () => {
      if (process.platform === 'win32') Menu.setApplicationMenu(null);
      await loadFilters();
      for (const target of [session.defaultSession]) {
        target.setPermissionRequestHandler((_contents, _permission, callback) =>
          callback(false),
        );
        target.setPermissionCheckHandler(() => false);
      }
      await createWindow();
      // The rest of the saved windows come back beside the first.
      const regular = await openProfile(false);
      while (regular.restore.length) await createWindow({ profile: regular });
      linksReady = true;
      await openPendingLinks();
      void startAutoUpdates();
      screen.on('display-metrics-changed', updateWindowPositions);
      screen.on('display-removed', updateWindowPositions);
      screen.on('display-added', updateWindowPositions);
      app.on('activate', () => {
        if (!BrowserWindow.getAllWindows().length) void createWindow();
      });
    })
    .catch((error) => {
      console.error(error);
      logExit(`startup failed: ${error?.stack ?? error}`);
      app.quit();
      process.exitCode = 1;
    });
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
