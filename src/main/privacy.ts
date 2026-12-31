import { app, dialog, ipcMain, utilityProcess, webContents } from 'electron';
import type {
  BrowserWindow,
  IpcMainEvent,
  Session,
  WebContents,
} from 'electron';
import Store from './profile-store';
import { FiltersEngine, Request as FilterRequest } from '@ghostery/adblocker';
import { readFile, mkdir, rename, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DEFAULT_PRIVACY } from '../shared/privacy';
import type {
  PrivacySettings,
  ShieldsState,
  PrivacyCommand,
} from '../shared/privacy';
import { isAppURL, isWebURL } from '../shared/navigation';
import { secureLoginOrigin } from '../shared/passwords';
import { enableCosmetics } from './cosmetics';
import { getDomain } from 'tldts';
import {
  cleanChromeUserAgent,
  firefoxUserAgent,
  isGoogleSignIn,
  signInHeaders,
} from '../shared/google-signin';

// Ship network rules, cosmetics and their scriptlets together so the first
// page never starts with only half of the blocking rules. Refreshes download
// filter lists only: scriptlets are code injected into every page, so they
// always come from the bundled engine that ships with (and is reviewed in)
// each Drift release, never from an unpinned remote branch.
const MIRROR =
  'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets';
const REMOTE = [
  'easylist/easylist.txt',
  'easylist/easyprivacy.txt',
  'peter-lowe/serverlist.txt',
  'ublock-origin/filters.txt',
  'ublock-origin/quick-fixes.txt',
  'ublock-origin/badware.txt',
  'ublock-origin/privacy.txt',
  'ublock-origin/resource-abuse.txt',
  'ublock-origin/unbreak.txt',
];
const REFRESH = 86400000;
let engine: FiltersEngine;
let engineBytes: Uint8Array | undefined;
// The rule indexes are views into the serialized buffer. All lookups are
// synchronous and fetch the current engine. After a successful swap only
// decoded resource strings survive, so we can release the old indexes now.
function activateFilters(next: FiltersEngine, bytes: Uint8Array) {
  const old = engineBytes;
  engine = next;
  engineBytes = bytes;
  if (
    old &&
    old.buffer instanceof ArrayBuffer &&
    'transfer' in old.buffer &&
    typeof old.buffer.transfer === 'function' &&
    old.buffer !== bytes.buffer &&
    old.byteOffset === 0 &&
    old.byteLength === old.buffer.byteLength
  ) {
    try {
      old.buffer.transfer(0);
    } catch {
      // Some host buffers cannot be detached. Leave those to normal GC.
    }
  }
}
let bundledResources: FiltersEngine['resources'];
let updatedAt = 0;
let filterError: string | null = null;
let refreshing: Promise<void> | null = null;
let activeDNS: PrivacySettings['dns'] = 'system';
function configureDNS(dns: PrivacySettings['dns']) {
  app.configureHostResolver({
    enableBuiltInResolver: dns !== 'system',
    secureDnsMode: dns === 'system' ? 'off' : 'secure',
    secureDnsServers:
      dns === 'cloudflare'
        ? ['https://cloudflare-dns.com/dns-query']
        : dns === 'quad9'
          ? ['https://dns.quad9.net/dns-query']
          : [],
  });
  activeDNS = dns;
}
export async function loadFilters() {
  const cache = path.join(app.getPath('userData'), 'filters');
  const cached = path.join(cache, 'engine.bin');
  await mkdir(cache, { recursive: true });
  const bundled = path.join(app.getAppPath(), 'assets/filters');
  const snapshot = JSON.parse(
    await readFile(path.join(bundled, 'full-engine.json'), 'utf8'),
  ) as { updatedAt: number };
  try {
    const modified = (await stat(cached)).mtimeMs;
    if (modified < snapshot.updatedAt) throw new Error('Superseded filters');
    const resources = FiltersEngine.deserialize(
      await readFile(path.join(__dirname, 'filter-resources.bin')),
    ).resources;
    if (!resources.scriptlets.length) throw new Error('Missing scriptlets');
    const bytes = await readFile(cached);
    const restored = FiltersEngine.deserialize(bytes);
    // Never use scriptlets from the writable cache, including older versions.
    restored.resources = resources;
    activateFilters(restored, bytes);
    updatedAt = modified;
  } catch {
    const bytes = await readFile(path.join(bundled, 'full-engine.bin'));
    activateFilters(FiltersEngine.deserialize(bytes), bytes);
    updatedAt = snapshot.updatedAt;
  }
  bundledResources = engine.resources;
  const update = () => {
    if (Date.now() - updatedAt >= REFRESH)
      void refreshFilters().catch(() => undefined);
  };
  update();
  setInterval(update, 3600000).unref();
}
export function refreshFilters(): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const cached = path.join(app.getPath('userData'), 'filters/engine.bin');
    const pending = `${cached}.${randomUUID()}.tmp`;
    try {
      await parseInWorker(
        REMOTE.map((file) => `${MIRROR}/${file}`),
        pending,
      );
      const bytes = await readFile(pending);
      const next = FiltersEngine.deserialize(bytes);
      next.resources = bundledResources;
      if (!next.resources.scriptlets.length)
        throw new Error('Missing scriptlets');
      await rename(pending, cached);
      activateFilters(next, bytes);
      updatedAt = Date.now();
      filterError = null;
    } catch {
      await unlink(pending).catch(() => undefined);
      filterError =
        'Filter updates failed; the last working bundled or cached rules remain active.';
      throw new Error(filterError);
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}
function parseInWorker(urls: string[], output: string) {
  return new Promise<void>((resolve, reject) => {
    const worker = utilityProcess.fork(
      path.join(__dirname, 'filter-worker.cjs'),
      [],
      { serviceName: 'Drift filter update' },
    );
    const timer = setTimeout(() => worker.kill(), 120000);
    let done = false;
    worker.once('message', (written: unknown) => {
      done = true;
      clearTimeout(timer);
      worker.kill();
      if (written === true) resolve();
      else reject(new Error('Filter parse failed'));
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      if (!done) reject(new Error('Filter worker stopped'));
    });
    worker.postMessage({ urls, output });
  });
}
export function cleanTracking(url: string): string {
  if (!isWebURL(url)) return url;
  return stripTracking(new URL(url));
}
// Network requests have already passed isWebURL. Reuse their URL for
// redirects and only allocate a deletion list when a tracker is present.
function stripTracking(value: URL): string {
  if (!value.search) return value.href;
  let remove: Set<string> | undefined;
  for (const key of value.searchParams.keys())
    if (
      /^utm_/i.test(key) ||
      /^(fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid)$/i.test(key)
    )
      (remove ??= new Set()).add(key);
  if (remove) for (const key of remove) value.searchParams.delete(key);
  return value.href;
}
export function localHost(host: string): boolean {
  return (
    ['localhost', '127.0.0.1', '[::1]'].includes(host) ||
    host.endsWith('.localhost')
  );
}
// Granted to web pages without a prompt, as Chrome does: fullscreen, clipboard
// writes from a click (site Copy buttons) and pointer lock for games and maps.
const SILENT_PERMISSIONS: string[] = [
  'fullscreen',
  'clipboard-sanitized-write',
  'pointerLock',
];
// After this many blocked prompts a page gets no more until it navigates.
const PROMPT_LIMIT = 3;
// Use the same HTTPS / local development boundary as credential filling.
// The requester and the page embedding it both need a secure origin.
export function permissionOriginsAllowed(requester: string, top: string) {
  return !!secureLoginOrigin(requester) && !!secureLoginOrigin(top);
}
export function permissionLabel(
  permission: string,
  mediaTypes?: ('video' | 'audio')[],
): string {
  if (permission === 'media') {
    const video = mediaTypes?.includes('video');
    const audio = mediaTypes?.includes('audio');
    return video && audio
      ? 'your camera and microphone'
      : video
        ? 'your camera'
        : audio
          ? 'your microphone'
          : 'your camera or microphone';
  }
  return (
    {
      camera: 'your camera',
      microphone: 'your microphone',
      geolocation: 'your location',
      notifications: 'notifications',
    }[permission] ?? permission
  );
}
function parse(value: unknown): PrivacySettings {
  if (!value || typeof value !== 'object')
    return structuredClone(DEFAULT_PRIVACY);
  const v = value as PrivacySettings;
  if (
    !Array.isArray(v.disabledSites) ||
    !v.disabledSites.every((x) => typeof x === 'string') ||
    !Array.isArray(v.httpSites) ||
    !v.httpSites.every((x) => typeof x === 'string') ||
    typeof v.httpsOnly !== 'boolean' ||
    typeof v.clearOnExit !== 'boolean' ||
    !['system', 'cloudflare', 'quad9'].includes(v.dns) ||
    !v.deniedPermissions ||
    typeof v.deniedPermissions !== 'object' ||
    Object.values(v.deniedPermissions).some(
      (x) => !Array.isArray(x) || !x.every((y) => typeof y === 'string'),
    )
  )
    throw new Error('Invalid privacy settings');
  return v;
}
export class PrivacyController {
  private settings = structuredClone(DEFAULT_PRIVACY);
  private store: Store<{ privacy: unknown }> | null = null;
  private counts = new Map<number, number>();
  private lifetime = 0;
  private statsStore: Store<{ blocked: unknown }> | null = null;
  private statsTimer: ReturnType<typeof setTimeout> | undefined;
  private upgrades = new Map<number, string>();
  private failed = new Map<number, string>();
  private grants = new Map<number, Set<string>>();
  // Prompts a page has had blocked, so a page cannot ask in a loop.
  private dismissed = new Map<number, Map<string, number>>();
  private active = true;
  private detach?: () => void;
  // Partitioned cookies set on third-party requests, by "page-site cookie-site".
  private partitioned = new Map<string, Map<string, string>>();
  constructor(
    private session: Session,
    // Windows of one profile share this controller; asks go to the page's own.
    private windowFor: (page: WebContents) => BrowserWindow,
    private privateWindow: boolean,
    private changed: () => void,
    private warning: (id: number) => void,
    private confirmExternal: (
      page: WebContents,
      origin: string,
      target: string,
    ) => Promise<boolean> = async () => false,
  ) {}
  async load() {
    if (!this.privateWindow) {
      try {
        const store = new Store<{ privacy: unknown }>({ name: 'privacy' });
        this.settings = parse(store.get('privacy'));
        this.store = store;
        const stats = new Store<{ blocked: unknown }>({ name: 'stats' });
        const saved = stats.get('blocked');
        this.lifetime =
          typeof saved === 'number' && Number.isSafeInteger(saved) && saved > 0
            ? saved
            : 0;
        this.statsStore = stats;
      } catch {
        filterError =
          'Privacy preferences could not be read. Defaults are active; the original file is preserved.';
      }
    }
    if (!this.privateWindow) configureDNS(this.settings.dns);
    this.attach();
  }
  get lifetimeBlocked() {
    return this.lifetime;
  }
  get configuration() {
    return this.settings;
  }
  state(id: number, url: string): ShieldsState {
    let site = '';
    try {
      // Internal pages such as drift://settings have no site controls.
      if (isWebURL(url)) site = new URL(url).hostname;
    } catch {
      /* Unparseable addresses have no site controls either. */
    }
    return {
      origin: isWebURL(url) ? new URL(url).origin : '',
      site,
      enabled: !this.settings.disabledSites.includes(site),
      blocked: this.counts.get(id) || 0,
      pendingHTTP: this.failed.get(id) || null,
      filterError,
      updatedAt,
      settings: { ...this.settings, dns: activeDNS },
      privateWindow: this.privateWindow,
    };
  }
  track(page: WebContents) {
    this.counts.set(page.id, 0);
    page.on('did-start-navigation', (_event, _url, inPlace, main) => {
      if (main && !inPlace) {
        this.counts.set(page.id, 0);
        this.grants.delete(page.id);
        this.dismissed.delete(page.id);
      }
    });
    page.on('did-fail-load', (_event, code, _description, url, main) => {
      const original = this.upgrades.get(page.id);
      let sameHost = false;
      try {
        sameHost =
          !!original && new URL(original).hostname === new URL(url).hostname;
      } catch {
        /* An unparsable failed address is not the upgraded page. */
      }
      if (main && code !== -3 && original && sameHost) {
        this.failed.set(page.id, original);
        this.upgrades.delete(page.id);
        this.warning(page.id);
      }
    });
    page.on('did-finish-load', () => this.upgrades.delete(page.id));
    page.once('destroyed', () => {
      this.counts.delete(page.id);
      this.upgrades.delete(page.id);
      this.failed.delete(page.id);
      this.grants.delete(page.id);
      this.dismissed.delete(page.id);
    });
  }
  private attach() {
    const session = this.session;
    const userAgent = cleanChromeUserAgent(session.getUserAgent());
    session.setUserAgent(userAgent);
    // Service workers and other contexts without a session UA fall back here.
    app.userAgentFallback = cleanChromeUserAgent(app.userAgentFallback);
    const signInAgent = firefoxUserAgent();
    const removeCosmetics = enableCosmetics(
      session,
      () => engine,
      (url) => {
        try {
          return !this.settings.disabledSites.includes(new URL(url).hostname);
        } catch {
          return false;
        }
      },
    );
    const top = (id: number | undefined) =>
      id ? webContents.fromId(id)?.getURL() || '' : '';
    session.webRequest.onBeforeRequest((details, callback) => {
      if (!this.active || !isWebURL(details.url)) {
        callback({});
        return;
      }
      const parsed = new URL(details.url);
      const url = stripTracking(parsed);
      if (url !== details.url) {
        callback({ redirectURL: url });
        return;
      }
      if (
        parsed.protocol === 'http:' &&
        this.settings.httpsOnly &&
        !localHost(parsed.hostname) &&
        !this.settings.httpSites.includes(parsed.hostname)
      ) {
        if (details.resourceType === 'mainFrame')
          this.upgrades.set(details.webContentsId ?? -1, url);
        parsed.protocol = 'https:';
        callback({ redirectURL: parsed.href });
        return;
      }
      // Reading the current page crosses the native boundary. This is
      // needed here only when there are site-specific exceptions.
      const filterable = details.resourceType !== 'mainFrame';
      let disabled = false;
      if (filterable && this.settings.disabledSites.length) {
        let site = parsed.hostname;
        try {
          const current = top(details.webContentsId);
          if (current) site = new URL(current).hostname;
        } catch {
          // Keep the request hostname when the page has no valid URL yet.
        }
        disabled = this.settings.disabledSites.includes(site);
      }
      // Drift owns the Electron listeners and cosmetic preload. Use the
      // core engine directly and keep its default tab ID for worker requests.
      const result =
        filterable && !disabled
          ? engine.match(
              FilterRequest.fromRawDetails({
                requestId: String(details.id),
                tabId: details.webContentsId ?? 0,
                sourceUrl: details.referrer,
                type: details.resourceType || 'other',
                url: details.url,
                _originalRequestDetails: details,
              }),
            )
          : null;
      const blocked = !!result && (result.match || !!result.redirect);
      if (blocked) {
        this.counts.set(
          details.webContentsId ?? -1,
          (this.counts.get(details.webContentsId ?? -1) || 0) + 1,
        );
        this.lifetime++;
        if (this.statsStore) {
          if (this.statsTimer) this.statsTimer.refresh();
          else
            this.statsTimer = setTimeout(() => {
              this.statsTimer = undefined;
              try {
                this.statsStore?.set('blocked', this.lifetime);
              } catch {
                /* Statistics are best-effort. */
              }
            }, 2000);
        }
        // Shields reads counters on demand. BrowserState has no counter, so
        // publishing every window here only redraws unrelated tabs.
      }
      // Redirects swap ad scripts for harmless stubs so players keep working.
      callback(
        result?.redirect
          ? { redirectURL: result.redirect.dataUrl }
          : { cancel: blocked },
      );
    });
    // Electron leaves third-party cookies on (the Chromium switch in index.ts
    // does not reach them), so Drift partitions them itself, as Firefox's Total
    // Cookie Protection does: a cookie another site sets inside this page lands
    // in a jar kept for this page's site only. Trackers cannot follow you from
    // site to site, while embeds and sign-in widgets keep a working jar (plain
    // stripping broke those, e.g. claude.ai artifacts).
    const siteOf = (url: string) => {
      const host = new URL(url).hostname;
      return getDomain(host) ?? host;
    };
    type Request = {
      url: string;
      resourceType: string;
      webContentsId?: number;
      referrer?: string;
    };
    // Service and shared workers send no webContentsId. Their referrer is the
    // page or worker that made the request. Workers a cross-site frame would
    // start are refused (preload/cookies.ts).
    // shortcut: a no-referrer request from a first-party worker still goes out
    // unpartitioned; tie worker requests to their page if Electron exposes that.
    const pageOf = (details: Request) =>
      details.webContentsId
        ? top(details.webContentsId)
        : (details.referrer ?? '');
    // Resolve the top page and both domains once per cookie operation.
    // Never cache across callbacks: the page may navigate in between.
    const thirdPartyJar = (details: Request) => {
      if (!this.active || details.resourceType === 'mainFrame') return null;
      const page = pageOf(details);
      // On even where ad blocking is off for the site, as the Shields panel says.
      // The request URL may exceed isWebURL's length cap.
      if (!/^https?:/i.test(details.url) || !isWebURL(page)) return null;
      const owner = siteOf(page);
      const site = siteOf(details.url);
      return owner === site ? null : `${owner} ${site}`;
    };
    // Keeps only the pairs Drift saw this site set here.
    const keep = (id: string, cookies: string) => {
      const jar = this.partitioned.get(id);
      if (!jar) return '';
      return cookies
        .split(/;\s*/)
        .filter((pair) => {
          const [name, value] = split(pair);
          return jar.get(name) === value;
        })
        .join('; ');
    };
    // Records the cookie in its jar and marks it Partitioned, so Chromium keeps
    // it apart too. Partitioned cookies must also be Secure; others are dropped.
    const remember = (id: string, cookie: string) => {
      const jar = this.partitioned.get(id) ?? new Map<string, string>();
      this.partitioned.delete(id);
      this.partitioned.set(id, jar);
      // shortcut: kept in memory for this run only, so after a restart an embed
      // starts without its earlier partitioned cookies; persist if that matters.
      if (this.partitioned.size > 2000) {
        const oldest = this.partitioned.keys().next();
        if (!oldest.done) this.partitioned.delete(oldest.value);
      }
      const [name, value] = split(cookie.split(';')[0]);
      jar.set(name, value);
      return /;\s*partitioned\s*(;|$)/i.test(cookie)
        ? cookie
        : `${cookie}; Partitioned`;
    };
    const header = (headers: Record<string, unknown>, name: string) => {
      for (const key in headers)
        if (
          key.length === name.length &&
          key.toLowerCase() === name &&
          Object.hasOwn(headers, key)
        )
          return key;
    };
    const split = (pair: string) => {
      const at = pair.indexOf('=');
      return at < 0
        ? ['', pair.trim()]
        : [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
    };
    session.webRequest.onBeforeSendHeaders((details, callback) => {
      const requestHeaders = isGoogleSignIn(details.url)
        ? signInHeaders(details.requestHeaders, signInAgent)
        : details.requestHeaders;
      const key = header(requestHeaders, 'cookie');
      const id = key && thirdPartyJar(details);
      if (key && id) {
        // Electron cannot say which jar a cookie came from, so only the
        // partitioned cookies Drift saw this site set here may go along.
        // Its first-party cookies, and any from before this protection, stay off.
        const kept = keep(id, requestHeaders[key]);
        if (kept) requestHeaders[key] = kept;
        else delete requestHeaders[key];
      }
      callback({ requestHeaders });
    });
    session.webRequest.onHeadersReceived((details, callback) => {
      const key =
        details.responseHeaders &&
        header(details.responseHeaders, 'set-cookie');
      const id = key && thirdPartyJar(details);
      if (!key || !id) {
        callback({});
        return;
      }
      const responseHeaders = { ...details.responseHeaders! };
      responseHeaders[key] = responseHeaders[key].map((cookie) =>
        remember(id, cookie),
      );
      callback({ responseHeaders });
    });
    // document.cookie in a frame another site embeds goes through the same
    // jar (preload/cookies.ts); null leaves a first-party frame alone.
    session.registerPreloadScript({
      type: 'frame',
      filePath: path.join(__dirname, '../preload/cookies.cjs'),
    });
    const frameCookie = (event: IpcMainEvent, op: unknown, value: unknown) => {
      // Only the owning session can answer a synchronous cookie query.
      if (event.sender.session !== session) return;
      const sender = event.senderFrame;
      const frame: Request = {
        // An about:blank or srcdoc frame shares its creator's cookies.
        url: /^https?:/i.test(sender?.url ?? '')
          ? sender!.url
          : (sender?.origin ?? ''),
        resourceType: 'subFrame',
        webContentsId: event.sender.id,
      };
      if (typeof value !== 'string') {
        event.returnValue = null;
        return;
      }
      const id = thirdPartyJar(frame);
      event.returnValue = !id
        ? null
        : op === 'set'
          ? remember(id, value)
          : op === 'get'
            ? keep(id, value)
            : '';
    };
    ipcMain.on('drift:frame-cookie', frameCookie);
    this.detach = () => {
      ipcMain.removeListener('drift:frame-cookie', frameCookie);
      removeCosmetics();
      if (this.privateWindow) retirePartition(session);
    };
    session.setPermissionCheckHandler(
      (page, permission, origin) =>
        !!page &&
        !this.settings.deniedPermissions[origin]?.includes(permission) &&
        ((SILENT_PERMISSIONS.includes(permission) && isWebURL(page.getURL())) ||
          (!!this.grants.get(page.id)?.has(`${origin}|${permission}`) &&
            permissionOriginsAllowed(origin, page.mainFrame.origin))),
    );
    session.setPermissionRequestHandler(
      (page, permission, callback, details) => {
        let origin = '';
        try {
          origin = new URL(details.requestingUrl || page.getURL()).origin;
        } catch {
          callback(false);
          return;
        }
        if (SILENT_PERMISSIONS.includes(permission)) {
          callback(isWebURL(origin));
          return;
        }
        if (permission === 'openExternal') {
          void this.openExternal(
            page,
            origin,
            'externalURL' in details ? details.externalURL : undefined,
          ).then(callback, () => callback(false));
          return;
        }
        const key = `${origin}|${permission}`;
        if (
          ![
            'media',
            'geolocation',
            'notifications',
            'camera',
            'microphone',
          ].includes(permission) ||
          !permissionOriginsAllowed(origin, page.mainFrame.origin) ||
          // Like Chrome, frames from another site (Gmail's hidden Meet frame) cannot ask for notifications.
          (permission === 'notifications' &&
            !details.isMainFrame &&
            origin !== page.mainFrame.origin) ||
          this.settings.deniedPermissions[origin]?.includes(permission) ||
          (this.dismissed.get(page.id)?.get(key) ?? 0) >= PROMPT_LIMIT
        ) {
          callback(false);
          return;
        }
        // Electron supplies a URL rather than a frame ID; ambiguous requests stay blocked.
        const frames = details.isMainFrame
          ? [page.mainFrame]
          : page.mainFrame.framesInSubtree.filter(
              (frame) => frame.url === details.requestingUrl,
            );
        if (frames.length !== 1 || frames[0].origin !== origin) {
          callback(false);
          return;
        }
        const frame = frames[0];
        let navigated = false;
        const navigation = (
          event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
        ) => {
          if (
            !event.isSameDocument &&
            (event.isMainFrame || event.frame === frame)
          )
            navigated = true;
        };
        page.on('did-start-navigation', navigation);
        const id = page.id;
        void dialog
          .showMessageBox(this.windowFor(page), {
            type: 'question',
            title: 'Site permission',
            message: `${origin} wants to use ${permissionLabel(
              permission,
              'mediaTypes' in details ? details.mediaTypes : undefined,
            )}.`,
            detail:
              'Allow applies to this page only. Your operating system may also ask for permission.',
            buttons: ['Block', 'Allow once', 'Always block for this site'],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
          })
          .then(({ response }) => {
            if (
              page.isDestroyed() ||
              navigated ||
              frame.isDestroyed() ||
              frame.origin !== origin ||
              !page.mainFrame.framesInSubtree.includes(frame) ||
              this.settings.deniedPermissions[origin]?.includes(permission)
            ) {
              callback(false);
              return;
            }
            if (response === 2) {
              this.settings.deniedPermissions[origin] = [
                ...new Set([
                  ...(this.settings.deniedPermissions[origin] || []),
                  permission,
                ]),
              ];
              this.save();
            }
            if (response !== 1) {
              const counts =
                this.dismissed.get(id) || new Map<string, number>();
              counts.set(key, (counts.get(key) ?? 0) + 1);
              this.dismissed.set(id, counts);
            }
            if (response === 1) {
              const grants = this.grants.get(id) || new Set<string>();
              grants.add(`${origin}|${permission}`);
              this.grants.set(id, grants);
            }
            callback(response === 1);
          })
          .catch(() => callback(false))
          .finally(() =>
            page.removeListener('did-start-navigation', navigation),
          );
      },
    );
  }
  // Links to mailto:, tel: and app protocols leave Drift only after the user
  // agrees; protocols that run local files or system tools never do.
  private async openExternal(
    page: WebContents,
    origin: string,
    target: string | undefined,
  ) {
    if (!isWebURL(origin) || !target || !isAppURL(target)) return false;
    const key = `${origin}|openExternal`;
    if ((this.dismissed.get(page.id)?.get(key) ?? 0) >= PROMPT_LIMIT)
      return false;
    const approved = await this.confirmExternal(page, origin, target);
    if (page.isDestroyed()) return false;
    if (!approved) {
      const counts = this.dismissed.get(page.id) || new Map<string, number>();
      counts.set(key, (counts.get(key) ?? 0) + 1);
      this.dismissed.set(page.id, counts);
    }
    return approved;
  }
  command(input: unknown, id: number, url: string) {
    if (!input || typeof input !== 'object')
      throw new Error('Invalid privacy command');
    const command = input as PrivacyCommand;
    const site = this.state(id, url).site;
    switch (command.type) {
      case 'site':
        if (!site || typeof command.enabled !== 'boolean')
          throw new Error('Invalid site');
        this.settings.disabledSites = this.settings.disabledSites.filter(
          (x) => x !== site,
        );
        if (!command.enabled) this.settings.disabledSites.push(site);
        break;
      case 'allow-http': {
        const original = this.failed.get(id);
        if (!original) throw new Error('No pending HTTP page');
        this.settings.httpSites = [
          ...new Set([...this.settings.httpSites, new URL(original).hostname]),
        ];
        this.failed.delete(id);
        this.save();
        return original;
      }
      case 'options':
        if (
          typeof command.httpsOnly !== 'boolean' ||
          typeof command.clearOnExit !== 'boolean' ||
          !['system', 'cloudflare', 'quad9'].includes(command.dns)
        )
          throw new Error('Invalid privacy options');
        this.settings.httpsOnly = command.httpsOnly;
        this.settings.clearOnExit = command.clearOnExit;
        this.settings.dns = command.dns;
        configureDNS(command.dns);
        break;
      case 'permission': {
        if (
          ![
            'media',
            'geolocation',
            'notifications',
            'camera',
            'microphone',
          ].includes(command.permission) ||
          typeof command.denied !== 'boolean' ||
          !isWebURL(url)
        )
          throw new Error('Invalid permission');
        const origin = new URL(url).origin;
        this.settings.deniedPermissions[origin] = (
          this.settings.deniedPermissions[origin] || []
        ).filter((x) => x !== command.permission);
        if (command.denied)
          this.settings.deniedPermissions[origin].push(command.permission);
        for (const grants of this.grants.values())
          grants.delete(`${origin}|${command.permission}`);
        break;
      }
      default:
        throw new Error('Invalid privacy command');
    }
    this.save();
    return null;
  }
  private save() {
    try {
      this.store?.set('privacy', this.settings);
    } catch {
      filterError = 'Privacy settings could not be saved.';
    }
    this.changed();
  }
  async clear() {
    this.partitioned.clear();
    await this.session.clearStorageData();
    await this.session.clearCache();
    await this.session.closeAllConnections();
  }
  dispose() {
    this.active = false;
    this.detach?.();
    this.detach = undefined;
    this.partitioned.clear();
    clearTimeout(this.statsTimer);
    try {
      this.statsStore?.set('blocked', this.lifetime);
    } catch {
      /* Statistics are best-effort. */
    }
  }
}

// Electron can retain the partition beyond the last private window.
// Deny late requests without retaining any profile data.
function retirePartition(session: Session) {
  session.webRequest.onBeforeRequest((_details, callback) =>
    callback({ cancel: true }),
  );
  session.webRequest.onBeforeSendHeaders(null);
  session.webRequest.onHeadersReceived(null);
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_page, _permission, callback) =>
    callback(false),
  );
}
