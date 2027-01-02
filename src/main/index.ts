import { isolatedPreferences } from './web-preferences';
import { mouseDragAvailable, moveByCaption } from './windows-move';
import {
  app,
  BaseWindow,
  BrowserWindow,
  webContents,
  ipcMain,
  session,
  protocol,
  nativeTheme,
  screen,
  Menu,
} from 'electron';
import type { Point, Rectangle, WebContents } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import Store from './profile-store';
import path from 'node:path';
import { availableParallelism, release } from 'node:os';
import { pathToFileURL } from 'node:url';
import { ACTIONS, sameTabList } from '../shared/browser';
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
import {
  isWebURL,
  NEW_TAB_URL,
  SETTINGS_URL,
  resolveInput,
} from '../shared/navigation';
import { PrivacyController, loadFilters, refreshFilters } from './privacy';
import { randomUUID } from 'node:crypto';
import { SettingsStore } from './settings';
import { DEFAULT_SETTINGS, searchTemplate, themeCSS } from '../shared/settings';
import { confirmExternalLink } from './external-prompt';
import { parseWorkspace, parseDownload } from '../shared/power';
import { Downloads } from './downloads';
import { openDownload } from './open-download';
import { PageTools, ZoomPreferences } from './page-tools';
import { PAGE_ACTIONS, parseFind } from '../shared/page-tools';
import type { PageAction } from '../shared/page-tools';
import { Extensions } from './extensions';
import { parseExtensionCommand } from '../shared/extensions';
import { pairedSidebar, snappedSidebar } from './window-layout';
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
const enabledFeatures = [
  app.commandLine.getSwitchValue('enable-features'),
  'ParallelDownloading',
];
const disabledFeatures = [
  app.commandLine.getSwitchValue('disable-features'),
  // Trade Chromium's pre-started spare renderer for one fewer idle process.
  'SpareRendererForSitePerProcess',
];
// Chromium fixes its compositor and renderer heap policy before app.ready.
// Use the same persisted preference as SettingsStore, without initializing
// another store or retaining the wallpaper during the rest of startup.
if (primaryInstance && process.platform === 'win32') {
  let mode = DEFAULT_SETTINGS.visualMode;
  let preferDedicated = DEFAULT_SETTINGS.preferDedicatedGPU;
  try {
    const saved = JSON.parse(
      readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8'),
    );
    mode = saved?.settings?.visualMode ?? mode;
    preferDedicated = saved?.settings?.preferDedicatedGPU ?? preferDedicated;
    // Opt-in only. Software graphics can reduce the GPU process footprint,
    // but video and WebGL apps may require the default hardware path.
    if (
      (mode === 'performance' || mode === 'balance') &&
      saved?.settings?.reduceGraphicsMemory === true
    )
      app.commandLine.appendSwitch('disable-gpu');
  } catch {
    // New profiles and unreadable settings use normal graphics. SettingsStore
    // handles reporting malformed data without overwriting the original.
  }
  if (mode === 'performance')
    app.commandLine.appendSwitch('disable-gpu-compositing');
  if (
    mode === 'balance' &&
    !app.commandLine.hasSwitch('disable-gpu') &&
    !app.commandLine.hasSwitch('disable-gpu-compositing')
  ) {
    // Chromium fixes the adapter at launch. Respect explicit adapter choices
    // and leave Windows in control on battery, timeout or unknown power.
    if (
      preferDedicated === true &&
      ![
        'force_low_power_gpu',
        'force_high_performance_gpu',
        'use-angle',
        'use-gl',
      ].some((key) => app.commandLine.hasSwitch(key))
    ) {
      const folder = app.isPackaged
        ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist', 'main')
        : __dirname;
      const power = spawnSync(path.join(folder, 'drift-power.exe'), [], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 350,
      });
      if (!power.error && power.status === 0)
        app.commandLine.appendSwitch('force_high_performance_gpu');
    }
    // Limit discardable transfers, such as cached images, across renderers.
    // Visible tiles, WebGL and video keep their hardware paths and budgets.
    const cacheLimit = 'force-gpu-mem-discardable-limit-mb';
    if (!app.commandLine.hasSwitch(cacheLimit))
      app.commandLine.appendSwitch(cacheLimit, '64');
    // Keep the baseline frame cache and avoid retaining large per-thread
    // caches and extra empty allocation spans across live renderers.
    const overrides = new Set(
      ['enable-features', 'disable-features'].flatMap((key) =>
        app.commandLine
          .getSwitchValue(key)
          .split(',')
          .map((flag) =>
            flag.trim().replace(/^\*/, '').split(/[<:]/, 1)[0].trim(),
          ),
      ),
    );
    for (const feature of [
      'ScalableFrameEviction',
      'PartitionAllocLargeThreadCacheSize',
      'PartitionAllocLargeEmptySlotSpanRing',
      'PartitionAllocAdjustSizeWhenInForeground',
    ]) {
      if (!overrides.has(feature)) disabledFeatures.push(feature);
    }
    // Let Chromium select the supported Dawn backend and apply its normal
    // driver checks. Explicit graphics choices take priority.
    if (
      !overrides.has('SkiaGraphite') &&
      ![
        'use-angle',
        'use-gl',
        'enable-skia-graphite',
        'disable-skia-graphite',
        'skia-graphite-dawn-backend',
      ].some((key) => app.commandLine.hasSwitch(key))
    )
      enabledFeatures.push('SkiaGraphite');
    // Follow the Windows compositor's refresh interval on supported builds.
    // Chromium checks the OS patch level before using this clock.
    if (!overrides.has('UseCompositorClockVSyncInterval'))
      enabledFeatures.push('UseCompositorClockVSyncInterval');
  }
  if (mode === 'performance' || mode === 'balance') {
    // Each renderer normally gets up to four raster workers on larger PCs.
    // Limit concurrent tile work across tabs without changing Balance's
    // hardware compositor. Leave smaller machines and explicit overrides alone.
    if (
      availableParallelism() >= 6 &&
      !app.commandLine.hasSwitch('num-raster-threads')
    )
      app.commandLine.appendSwitch('num-raster-threads', '2');
    if (!app.commandLine.hasSwitch('js-flags')) {
      // Let V8 consider reclaiming idle heaps earlier. The engine still
      // decides whether to collect. Don't cap live heaps or interrupt pages.
      const flags = ['--optimize-for-size'];
      if (mode === 'balance')
        flags.push(
          '--gc-memory-reducer-start-delay-ms=10000',
          '--memory-reducer-delay-ms=4000',
        );
      app.commandLine.appendSwitch('js-flags', flags.join(','));
    }
  }
}
app.commandLine.appendSwitch('test-third-party-cookie-phaseout');
// Big downloads fetch several parts of the file at once, where the server
// allows it. This helps when a server limits each connection, not when the
// internet connection itself is the limit.
app.commandLine.appendSwitch(
  'enable-features',
  enabledFeatures.filter(Boolean).join(','),
);
app.commandLine.appendSwitch(
  'disable-features',
  disabledFeatures.filter(Boolean).join(','),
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
  personal: ReturnType<typeof openPersonalProfile>;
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
  // Until the last window is restored, the on-disk session is more complete.
  if (!profile.store || !profile.windows.length || profile.restore.length)
    return;
  const [first, ...rest] = profile.windows.map((handle) => handle.tabs.saved);
  try {
    profile.lastSaved = profile.store.saveSnapshot(
      { session: first, windows: rest },
      profile.lastSaved,
    );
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
// Explicit launch only. Never change the saved startup preference or reset a profile.
const replayWelcome = process.argv.includes('--show-welcome');
function openPersonalProfile(privateWindow: boolean) {
  const store = privateWindow
    ? null
    : new Store<{ name: string; welcomed: boolean }>({ name: 'profile' });
  let name = '';
  let first = false;
  try {
    if (store) {
      const existing = store.get('name');
      if (typeof existing === 'string') name = existing.trim().slice(0, 48);
      first =
        replayWelcome ||
        ((app.isPackaged ||
          !!process.env.DRIFT_DEV_URL ||
          process.env.DRIFT_WELCOME === '1') &&
          ![
            store.path,
            ...['session.json', 'settings.json'].map((f) =>
              path.join(app.getPath('userData'), f),
            ),
          ].some((file) => existsSync(file)));
    }
  } catch {
    /* An unreadable profile should not block browsing. */
  }
  return {
    get name() {
      return name;
    },
    takeWelcome() {
      if (!first || !store) return false;
      first = false;
      try {
        store.set('welcomed', true);
      } catch {
        return false;
      }
      return true;
    },
    save(input: unknown) {
      if (
        !store ||
        typeof input !== 'string' ||
        input.length > 48 ||
        /\p{Cc}/u.test(input)
      )
        throw new Error('Invalid profile name');
      store.set({ name: input.trim(), welcomed: true });
      name = input.trim();
    },
  };
}
async function loadProfile(partition: string, privateWindow: boolean) {
  const personal = openPersonalProfile(privateWindow);
  let store: Store<{ session: unknown; windows: unknown }> | null = null;
  let storageError: string | null = null;
  const saved: SavedSession[] = [];
  try {
    if (!privateWindow) {
      store = new Store<{ session: unknown; windows: unknown }>({
        name: 'session',
      });
      const { session: value, windows: others } = store.read();
      const first = parseSession(value);
      if (first) saved.push(first);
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
    // Reading a malformed file can fail after the store was constructed.
    // Leave it untouched for the rest of this profile's lifetime.
    store = null;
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
  const restore =
    settings.value.startup === 'restore' || (replayWelcome && !privateWindow);
  const previous = restore ? [] : [...saved];
  if (!restore) saved.splice(1);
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
      if (handle) void handle.tabs.openSettings('privacy');
    },
    async (page, origin, target) => {
      const handle = windows.find(
        (w) => w.tabs.active.view.webContents === page,
      );
      if (!handle) return false;
      const approved = await confirmExternalLink(
        handle.win,
        page,
        origin,
        target,
        themeCSS({ ...settings.value, wallpaper: '' }, settings.dark),
      );
      return (
        approved &&
        !handle.win.isDestroyed() &&
        handle.tabs.active.view.webContents === page
      );
    },
  );
  await privacy.load();
  if (!privateWindow) app.once('will-quit', () => privacy.dispose());
  // Private windows neither offer to save nor fill saved passwords.
  if (!privateWindow) {
    await passwords.load();
    passwords.enable(pageSession, (page) => {
      const handle = windows.find(
        (w) => !w.win.isDestroyed() && w.tabs.active.view.webContents === page,
      );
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
          // The extension API can start after the first tab was created.
          // Enumerate live pages once rather than retaining a second tab list.
          existing: () =>
            webContents.getAllWebContents().flatMap((page) => {
              const handle = windows.find(
                (w) => !w.win.isDestroyed() && w.tabs.owns(page),
              );
              return handle
                ? [
                    {
                      page,
                      win: handle.win,
                      active: handle.tabs.active?.view.webContents === page,
                    },
                  ]
                : [];
            }),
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
    settings.value.downloadRetention,
    privateWindow,
  );
  const chatToken = randomUUID();
  let welcomeToken: string | undefined;
  if (pageSession.protocol.isProtocolHandled('drift'))
    pageSession.protocol.unhandle('drift');
  pageSession.protocol.handle('drift', async (request) => {
    if (request.method === 'POST' && request.url === 'drift://newtab/welcome') {
      const tabs = focused()?.tabs;
      const form = await request.formData().catch(() => null);
      if (
        !form ||
        !welcomeToken ||
        form.get('token') !== welcomeToken ||
        tabs?.active.view.webContents.getURL() !== NEW_TAB_URL
      )
        return new Response('Forbidden', { status: 403 });
      welcomeToken = undefined;
      try {
        if (form.get('action') !== 'skip') personal.save(form.get('name'));
      } catch {
        return new Response(
          'Unable to save the name. Open a new tab to continue.',
          { status: 400 },
        );
      }
      setImmediate(() => {
        for (const w of windows) w.tabs.refreshNewTabs();
      });
      return new Response(null, { status: 204 });
    }
    // The new tab box posts an image with the selected chat command.
    // Only Drift's own new tab page may: protocol handlers see no Origin, so
    // the post must carry the secret that only that page can read.
    if (request.method === 'POST' && request.url === 'drift://newtab/chat') {
      const tabs = focused()?.tabs;
      try {
        const form = await request.formData();
        if (
          form.get('token') !== chatToken ||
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
        if (typeof text === 'string') tabs.askChat(text, image);
      } catch {
        return new Response('Bad request', { status: 400 });
      }
      // No content: the page stays while the tab heads to the chosen service.
      return new Response(null, { status: 204 });
    }
    const welcome =
      request.method === 'GET' &&
      request.url === NEW_TAB_URL &&
      personal.takeWelcome();
    if (welcome) welcomeToken = randomUUID();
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
      chatToken,
      privateWindow,
      personal.name,
      welcome ? welcomeToken : undefined,
    );
  });
  return {
    partition,
    privateWindow,
    personal,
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
// A live drag can finish over the source page. Only consider windows behind
// that page when the source itself followed the pointer as a single tab.
async function tearOff(
  source: DriftWindow,
  id: string,
  liveDrop?: Point,
  normal = source.win.getNormalBounds(),
) {
  const point = liveDrop ?? screen.getCursorScreenPoint();
  const within = inside(source.win.getBounds(), point);
  if (within && !liveDrop) return;
  const only = source.tabs.state.tabs.length === 1;
  const area = screen.getDisplayNearestPoint(point).workArea;
  const target = source.profile.windows.find(
    (handle) =>
      (!within || only) &&
      handle !== source &&
      handle.win.isVisible() &&
      !handle.win.isMinimized() &&
      inside(handle.win.getBounds(), point),
  );
  const width = Math.min(normal.width, area.width);
  const height = Math.min(normal.height, area.height);
  const bounds = {
    width,
    height,
    x: Math.max(area.x, Math.min(point.x - 120, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(point.y - 16, area.y + area.height - height)),
  };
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
    await createWindow({
      profile: source.profile,
      adopt: moved,
      bounds,
    });
  } catch (error) {
    console.error('Could not open a window for the tab:', error);
    if (!source.win.isDestroyed()) source.tabs.adopt(moved);
    else moved.tab.view?.webContents?.close();
  }
}
function browserHost(profile: Profile, bounds?: Rectangle) {
  const { privateWindow, settings } = profile;
  const chromeSession = privateWindow
    ? session.fromPartition('drift-private-chrome')
    : session.defaultSession;
  chromeSession.setPermissionRequestHandler((_page, _permission, callback) =>
    callback(false),
  );
  chromeSession.setPermissionCheckHandler(() => false);
  return new BrowserWindow({
    ...(bounds ?? { width: 1320, height: 860 }),
    minWidth: 640,
    minHeight: 440,
    frame: false,
    show: false,
    backgroundColor: nativeGlass
      ? '#00000000'
      : settings.value.theme === 'black'
        ? '#000000'
        : settings.dark
          ? '#101011'
          : '#eeeee9',
    icon: path.join(__dirname, '../../assets/icon/icon.png'),
    webPreferences: {
      ...isolatedPreferences,
      session: chromeSession,
      preload: path.join(__dirname, '../preload/index.cjs'),
    },
  });
}
async function createWindow(
  options: {
    privateWindow?: boolean;
    profile?: Profile;
    adopt?: MovedTab;
    existing?: BrowserWindow;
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
  const win = options.existing ?? browserHost(profile, options.bounds);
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
    downloadVersion: profile.downloads.version,
    downloadHistoryVersion: profile.downloads.history.version,
    storageError:
      profile.downloads.history.error ||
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
  let lastSettings: BrowserState['settings'] | undefined;
  let lastTabs: BrowserState['tabs'] | undefined;
  win.webContents.on('did-start-loading', () => {
    lastSettings = undefined;
    lastTabs = undefined;
  });
  const publish = () => {
    publishTimer ??= setTimeout(publishNow, 0);
  };
  const publishNow = () => {
    publishTimer = null;
    if (!ready || win.isDestroyed() || win.webContents.isCrashed()) return;
    const snapshot = state();
    // The hover card goes with dialogs and with the tab it describes.
    if (
      card.tabId &&
      (snapshot.overlay ||
        snapshot.htmlFullscreen ||
        !snapshot.tabs.some((t) => t.id === card.tabId))
    )
      card.hide();
    // A wallpaper can be several MiB. Send preferences once per change, not
    // on every title, progress, or tab event. getState() is always complete.
    const { settings: preferences, tabs: list, ...update } = snapshot;
    win.webContents.send(
      'drift:state',
      lastSettings !== preferences
        ? snapshot
        : sameTabList(lastTabs, list)
          ? update
          : { ...update, tabs: list },
    );
    lastSettings = preferences;
    lastTabs = list;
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
  let pilot: ReturnType<typeof import('./pilot').createPilot> | undefined;
  function stopPilot() {
    if (!pilot) return false;
    pilot.stop();
    return true;
  }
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
      stopPilot,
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
      tab: (id) => tabs.tabInfo(id),
      page: (id) => tabs.mediaPage(id),
      toggle: (id) => tabs.command({ type: 'play-pause', id }),
    },
  );
  const replay = replayWelcome && !privateWindow;
  if (options.adopt) tabs.adopt(options.adopt);
  else
    tabs.restore(
      options.session ??
        (settings.value.startup === 'restore' || replay ? saved : null),
    );
  tabs.syncEssentials();
  if (
    replay &&
    !profile.windows.length &&
    tabs.active.state.url !== NEW_TAB_URL
  )
    tabs.create();
  function runPageAction(action: PageAction) {
    if (
      tabs.currentOverlay &&
      !(
        ['settings', 'menu'].includes(tabs.currentOverlay) &&
        action.startsWith('zoom-')
      )
    )
      tabs.closeOverlay();
    pageTools.action(action);
    if (action.startsWith('zoom-')) tabs.refreshMenuZoom();
  }
  if (saved)
    settings.value = {
      ...settings.value,
      expandedWidth:
        saved.sidebar.width === 224
          ? DEFAULT_SETTINGS.expandedWidth
          : saved.sidebar.width,
    };
  const downloads = profile.downloads;
  const openFile = (file: string) =>
    openDownload(win, file, (pdf) => {
      tabs.closeOverlay();
      tabs.create(pdf);
    });
  let cssKey: string | null = null;
  let previousTheme: unknown[] | undefined;
  const applySettings = async () => {
    downloads.history.setRetention(settings.value.downloadRetention);
    pageTools.setDefaultZoom(settings.value.defaultZoom);
    // Web pages (prefers-color-scheme), scrollbars and native menus follow the
    // Drift theme too. Changing it fires 'updated', which lands back here once.
    // Black is a dark theme as far as pages and native UI are concerned.
    const source =
      settings.value.theme === 'black' ? 'dark' : settings.value.theme;
    if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
    const black = settings.value.theme === 'black';
    const glass =
      nativeGlass &&
      settings.value.glassEffect &&
      settings.value.visualMode !== 'performance';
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
            ? '#101011'
            : '#eeeee9',
    );
    win.contentView.setBackgroundColor('#00000000');
    tabs.updateSidebar({
      width: settings.value.expandedWidth,
      ...(settings.value.lockCollapsed && { pinned: false, expanded: false }),
    });
    tabs.layout();
    const theme = themeCSS(settings.value, settings.dark, nativeGlass);
    // Keep references to the preference values, never another copy of the
    // entire encoded wallpaper. Sidebar and shortcut edits leave tabs alone.
    const {
      theme: palette,
      visualMode,
      glassEffect,
      homeBackground,
      radius,
      wallpaper,
      accent,
      highlight,
    } = settings.value;
    const home = [
      palette,
      settings.dark,
      visualMode,
      glassEffect,
      homeBackground,
      radius,
      wallpaper,
      accent,
      highlight,
    ];
    const refreshHome =
      previousTheme && home.some((value, i) => value !== previousTheme?.[i]);
    previousTheme = home;
    const next = await win.webContents.insertCSS(
      theme + '\n' + settings.value.customCSS,
    );
    if (cssKey) await win.webContents.removeInsertedCSS(cssKey);
    cssKey = next;
    tabs.applyResourceSettings();
    if (refreshHome) tabs.refreshNewTabs();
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
      if (tabs.currentOverlay === 'downloads') return;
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
                open: () => openFile(download.file()),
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
  handle('drift:pilot', 1, async (command) => {
    if (command === 'stop') stopPilot();
    else if (command === 'start' || command === 'copy') {
      if (
        privateWindow ||
        tabs.active.state.url !== SETTINGS_URL ||
        !win.isVisible() ||
        win.isMinimized()
      )
        throw new Error('Open Settings in a regular window.');
      if (command === 'start' && !pilot) {
        // Separate build entry. Opening Settings does not load MCP or bind a socket.
        const { createPilot } = module.require(
          './pilot.cjs',
        ) as typeof import('./pilot');
        pilot = createPilot(
          win,
          () => {
            const tab = tabs.active;
            if (
              !tab.layout?.visible ||
              tab.previewSourceId ||
              tab.view.webContents.isDestroyed()
            )
              throw new Error('No visible page.');
            return tab.view.webContents;
          },
          (url) => tabs.create(url),
          () => {
            pilot = undefined;
          },
        );
        await pilot.start();
      }
      if (command === 'copy') {
        if (!pilot) throw new Error('Session expired.');
        await pilot.copy();
      }
    } else if (command !== 'status') throw new Error('Invalid Pilot command.');
    return pilot?.status() ?? { running: false, expiresAt: null, url: null };
  });
  handle('drift:find', 1, (input) => pageTools.findCommand(parseFind(input)));
  handle('drift:workspace', 1, (input) =>
    tabs.workspace(parseWorkspace(input)),
  );
  handle('drift:split-ratio', 1, (input) => tabs.setSplitRatio(input));
  handle('drift:downloads', 0, () => downloads.state);
  handle('drift:download-history', 0, () => downloads.finished);
  handle('drift:download', 1, async (input) => {
    const command = parseDownload(input);
    if (command.type === 'open') return openFile(downloads.file(command.id));
    if (command.type !== 'drag') return downloads.command(command);
    // A real file drag, so it drops into other apps or onto a page. The page
    // shows again first, since the downloads panel covers it.
    const file = downloads.file(command.id);
    tabs.closeOverlay();
    win.webContents.startDrag({ file, icon: await app.getFileIcon(file) });
  });
  handle('drift:navigate', 1, (input) => {
    if (typeof input === 'string' && tabs.askChat(input))
      return tabs.closeOverlay();
    const url = resolveInput(input, searchTemplate(settings.value));
    tabs.closeOverlay();
    return tabs.navigate(url);
  });
  handle('drift:close-overlay', 0, () => tabs.closeOverlay());
  // The image reaches Google only here, when the user presses Enter.
  // A pasted image and a chat command from the command bar.
  handle('drift:chat-image', 2, (image, text) => {
    const { image: bytes } = checkImage(image);
    if (typeof text !== 'string' || !tabs.askChat(text, bytes))
      throw new Error('Use /claude or /gpt with a question.');
    tabs.closeOverlay();
  });
  // A chat question about the open page, from the command bar.
  handle('drift:chat-page', 1, async (text) => {
    if (typeof text !== 'string' || !(await tabs.askChatAboutPage(text)))
      throw new Error('This page cannot be shared.');
    tabs.closeOverlay();
  });
  handle('drift:lens', 2, (image, text) => {
    const { url, options } = lensUpload(image, text);
    tabs.closeOverlay();
    tabs.create(url, undefined, true, undefined, undefined, options);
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
  handle('drift:passwords', 1, (input) => {
    if (privateWindow)
      throw new Error('Passwords are unavailable in private windows.');
    return passwords.command(parsePasswordCommand(input), win);
  });
  handle('drift:profile-name', 0, () => profile.personal.name);
  handle('drift:set-profile-name', 1, (input) => {
    profile.personal.save(input);
    for (const w of profile.windows) w.tabs.refreshNewTabs();
  });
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
    const { detectBrowserSources, publicImportSource } =
      await import('./browser-import');
    return (await detectBrowserSources(importRoots)).map(publicImportSource);
  });
  handle('drift:import-browser', 1, async (input) => {
    if (privateWindow)
      throw new Error('Browser imports are available in regular windows.');
    const request = parseBrowserImport(input);
    const helper =
      process.platform === 'win32'
        ? path.join(
            app.isPackaged
              ? path.join(
                  process.resourcesPath,
                  'app.asar.unpacked',
                  'dist',
                  'main',
                )
              : __dirname,
            'drift-bookmarks.exe',
          )
        : undefined;
    const { readBrowserImport } = await import('./browser-import');
    const prepared = await readBrowserImport(importRoots, request, helper);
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
        result.bookmarksSkipped = merged.skipped + prepared.skipped;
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
    privacy.state(
      tabs.privacyTarget.view.webContents.id,
      tabs.privacyTarget.state.url,
    ),
  );
  handle('drift:privacy', 1, async (input) => {
    if (
      input &&
      typeof input === 'object' &&
      (input as { type?: unknown }).type === 'update-filters'
    ) {
      if (Object.keys(input).some((key) => key !== 'type'))
        throw new Error('Invalid privacy command');
      const target = tabs.privacyTarget.view.webContents;
      await refreshFilters();
      for (const handle of windowHandles) handle.publish();
      if (
        !target.isDestroyed() &&
        target === tabs.privacyTarget.view.webContents
      )
        target.reload();
      return;
    }
    const url = privacy.command(
      input,
      tabs.privacyTarget.view.webContents.id,
      tabs.privacyTarget.state.url,
    );
    if (url) {
      tabs.select(tabs.privacyTarget.state.id);
      return tabs.navigate(url);
    }
    if ((input as { type: string }).type === 'site')
      tabs.privacyTarget.view.webContents.reload();
  });
  handle('drift:tab-card', 1, (input) => {
    const anchor = parseTabCardAnchor(input);
    if (!anchor || tabs.currentOverlay || !win.isFocused()) card.hide();
    else void card.show(anchor, () => tabs.cardDetails(anchor.id));
  });
  // The now-playing controls beside the sidebar's disc; null when the pointer
  // leaves it.
  handle('drift:media-card', 1, (input) => {
    if (input === null) return mediaCard.leave();
    const anchor = parseTabCardAnchor(input);
    if (!anchor || tabs.currentOverlay || !win.isFocused()) mediaCard.hide();
    else {
      card.hide();
      void mediaCard.show(anchor);
    }
  });
  // A native drag must keep the very same HWND after mouse-up. Defer
  // navigation of the new window's chrome until the transfer commits.
  let cancelNative: (() => void) | undefined;
  function nativeTabMove(
    id: string,
    only: boolean,
    normal: Rectangle,
    maximized: boolean,
  ) {
    const point = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(point).workArea;
    const original = win.getBounds();
    const state = tabs.state;
    const strip = state.sidebar.expanded
      ? state.sidebar.width
      : settings.value.collapsedWidth;
    const bounds = {
      x: point.x - 120,
      y: point.y - 16,
      width: Math.min(normal.width, area.width),
      height: Math.min(normal.height, area.height),
    };
    const host = only ? win : browserHost(profile, bounds);
    const resize = () => tabs.resizeFloat(host);
    let dispose: (() => void) | undefined;
    const finish = (cancelled: boolean) => {
      if (!cancelNative) return;
      cancelNative = undefined;
      dispose?.();
      if (!only) {
        host.removeListener('resize', resize);
        tabs.restoreView(host);
      }
      const drop = screen.getCursorScreenPoint();
      const snapped =
        !host.isDestroyed() && (host.isSnapped() || host.isMaximized());
      const overStrip =
        inside(original, drop) &&
        (settings.value.toolbarLayout === 'top'
          ? drop.y - original.y < state.topInset
          : state.sidebarPosition === 'left'
            ? drop.x - original.x < strip
            : original.x + original.width - drop.x < strip);
      if (
        cancelled ||
        host.isDestroyed() ||
        win.isDestroyed() ||
        (!snapped && overStrip)
      ) {
        if (!only && !host.isDestroyed()) host.destroy();
        if (!win.isDestroyed()) {
          if (only) {
            win.setBounds(normal);
            if (maximized) win.maximize();
          }
          win.focus();
        }
        return;
      }
      const merge =
        !snapped &&
        (only || !inside(original, drop)) &&
        profile.windows.some(
          (w) =>
            w !== current &&
            w.win.isVisible() &&
            !w.win.isMinimized() &&
            inside(w.win.getBounds(), drop),
        );
      if (merge) {
        if (!only) host.destroy();
        void tearOff(current, id, drop, normal).catch(console.error);
      } else if (!only) {
        const moved = tabs.detach(id);
        void createWindow({ profile, adopt: moved, existing: host }).catch(
          (error) => {
            console.error('Could not finish tab move:', error);
            if (!host.isDestroyed()) host.destroy();
            if (!win.isDestroyed()) tabs.adopt(moved);
          },
        );
      }
    };
    cancelNative = () => finish(true);
    try {
      if (only) {
        if (maximized) win.unmaximize();
        win.setBounds(bounds);
      } else {
        tabs.floatView(id, host);
        host.on('resize', resize);
        host.show();
      }
      dispose = moveByCaption(host, finish);
    } catch (error) {
      finish(true);
      throw error;
    }
  }
  // Touch, synthetic pointers and non-Windows platforms keep the lightweight drag.
  let drag:
    | {
        id: string;
        host: BaseWindow;
        normal: Rectangle;
        maximized: boolean;
      }
    | undefined;
  function stopFloating(cancel = true) {
    if (!drag) return;
    const { host, normal, maximized } = drag;
    drag = undefined;
    if (host === win) {
      if (cancel && !win.isDestroyed()) {
        win.setBounds(normal);
        if (maximized) win.maximize();
      }
    } else {
      try {
        tabs.restoreView(host);
      } finally {
        if (!host.isDestroyed()) host.destroy();
      }
    }
  }
  function floatTab(id: string, point: Point) {
    if (drag && drag.id !== id) stopFloating();
    const area = screen.getDisplayNearestPoint(point).workArea;
    if (!drag) {
      const items = tabs.state.tabs;
      if (!items.some((t) => t.id === id)) throw new Error('Unknown tab.');
      const normal = win.getNormalBounds();
      const maximized = win.isMaximized();
      if (win.isFocused() && mouseDragAvailable())
        return nativeTabMove(id, items.length === 1, normal, maximized);
      if (items.length === 1) {
        drag = { id, host: win, normal, maximized };
        if (maximized) win.unmaximize();
      } else {
        const host = new BaseWindow({
          width: Math.min(normal.width, area.width),
          height: Math.min(normal.height, area.height),
          frame: false,
          focusable: false,
          show: false,
          skipTaskbar: true,
          backgroundColor: settings.dark ? '#101011' : '#eeeee9',
        });
        drag = { id, host, normal, maximized };
        try {
          host.setIgnoreMouseEvents(true);
          tabs.floatView(id, host);
        } catch (error) {
          stopFloating();
          throw error;
        }
      }
    }
    const host = drag.host;
    if (host.isDestroyed()) return stopFloating();
    host.setPosition(point.x - 120, point.y - 16, false);
    if (host !== win && !host.isVisible()) host.showInactive();
  }
  handle('drift:tab', 1, (input) => {
    const command = parseTabCommand(input);
    if (cancelNative) return;
    if (command.type === 'float-tab') {
      // Release the hover preview immediately. It cannot be reused during
      // a window move and would otherwise linger for five seconds.
      if (!drag) card.dispose();
      return floatTab(command.id, command);
    }
    if (command.type === 'cancel-float' || command.type === 'drop-tab') {
      if (drag?.id !== command.id) return;
      const normal = drag.normal;
      stopFloating(command.type === 'cancel-float');
      if (command.type === 'drop-tab')
        return tearOff(current, command.id, command, normal);
      return;
    }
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
        if (tabs.currentOverlay === 'menu') return tabs.closeOverlay();
        return tabs.openOverlay('menu');
      case 'open-command':
        return tabs.openOverlay('command');
      case 'show-history':
        return tabs.openOverlay('history');
      case 'show-bookmarks':
        return tabs.openOverlay('bookmarks');
      case 'show-shields':
        return tabs.openSettings('privacy');
      case 'private-window':
        return createWindow({ privateWindow: true });
      case 'show-settings':
        return tabs.openSettings();
      case 'show-workspaces':
        return tabs.openOverlay('workspaces');
      case 'download-history':
        return tabs.openSettings('downloads');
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
    stopFloating();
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
    downloads.clearOnExit();
    library.clearHistory();
    library.flush();
    profile.icons.clear();
    try {
      clearedStore = profile.store;
      profile.store?.delete('session');
      profile.store?.delete('windows');
      profile.lastSaved = '';
      // Kept off until this window is gone, so its last save cannot undo it.
      profile.store = null;
      zoom.values = {};
      zoom.store?.delete('zoom');
    } catch (error) {
      console.error('Could not clear the saved session:', error);
    }
  };
  win.on('close', (event) => {
    cancelNative?.();
    stopFloating();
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
  // The shell and the pages live in separate renderers. Reload only the
  // shell, keeping active pages, form input and navigation history intact.
  let lastRecovery = -Infinity;
  win.webContents.on('render-process-gone', (_event, details) => {
    cancelNative?.();
    stopFloating();
    logExit(`window interface gone: ${details.reason}`);
    if (
      !ready ||
      quitting ||
      current.closing ||
      details.reason === 'clean-exit'
    )
      return;
    const now = performance.now();
    if (now - lastRecovery < 30000) {
      logExit('window interface recovery stopped after repeated crashes');
      return;
    }
    lastRecovery = now;
    setImmediate(() => {
      if (quitting || current.closing || win.isDestroyed()) return;
      // The lost overlay hid the native page views and cannot dismiss itself.
      if (tabs.currentOverlay) tabs.closeOverlay();
      void win.loadURL(uiURL).then(publish, (error: unknown) => {
        if (!win.isDestroyed())
          logExit(`interface recovery failed: ${String(error)}`);
      });
    });
  });
  win.webContents.on('render-process-gone', stopPilot);
  win.webContents.on('did-start-navigation', stopPilot);
  win.on('closed', () => {
    stopPilot();
    cancelNative?.();
    stopFloating();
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

  // Re-activating the dropped window can steal focus from Snap Assist.
  if (!options.existing) win.show();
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
      if (target.tabs.currentOverlay) target.tabs.closeOverlay();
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
