import { Menu, app, clipboard } from 'electron';
import type {
  BrowserWindow,
  ContextMenuParams,
  MenuItem,
  WebContents,
  MenuItemConstructorOptions,
} from 'electron';
import Store from './profile-store';
import { isWebURL, SETTINGS_URL } from '../shared/navigation';
import { listeners } from './listeners';
import { parseZoom, zoomOrigin } from '../shared/page-tools';
import type { FindState, FindCommand, PageAction } from '../shared/page-tools';
import {
  isTranslated,
  originalURL,
  translateLanguage,
  translateURL,
} from '../shared/translate';
// Runs in each frame. Leaves picture-in-picture if it is on, otherwise puts the
// playing (or largest) video into Chromium's own picture-in-picture window.
const PIP_SCRIPT = `(async () => {
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    return 'exit';
  }
  const videos = [...document.querySelectorAll('video')].filter(
    (v) => v.readyState > 0 && v.videoWidth > 0,
  );
  if (!videos.length) return 'none';
  const area = (v) => v.clientWidth * v.clientHeight;
  const video =
    videos.find((v) => !v.paused) ?? videos.sort((a, b) => area(b) - area(a))[0];
  video.disablePictureInPicture = false;
  await video.requestPictureInPicture();
  return 'open';
})()`;
export class ZoomPreferences {
  values: Record<string, number> = {};
  store: Store<{ zoom: unknown }> | null = null;
  error: string | null = null;
  async load(privateWindow: boolean) {
    try {
      const store = new Store<{ zoom: unknown }>({ name: 'zoom' });
      const saved = store.get('zoom');
      if (saved !== undefined) this.values = parseZoom(saved);
      if (!privateWindow) this.store = store;
    } catch {
      this.error =
        'Zoom preferences could not be read. The original file is preserved.';
    }
  }
}
export class PageTools {
  private defaultZoom = 1;
  setDefaultZoom(percent: number) {
    const factor = percent / 100;
    if (factor === this.defaultZoom) return;
    this.defaultZoom = factor;
    for (const child of this.win.contentView.children) {
      const page = (child as Electron.WebContentsView).webContents;
      if (!page || page.isDestroyed()) continue;
      const origin = zoomOrigin(page.getURL());
      if (origin && this.zoom.values[origin] === undefined)
        page.setZoomFactor(factor);
    }
  }
  find: FindState | null = null;
  error: string | null = null;
  // Items extensions add through chrome.contextMenus.
  extraItems: (page: WebContents, params: ContextMenuParams) => MenuItem[] =
    () => [];
  private target: WebContents | null = null;
  private request = 0;
  constructor(
    private win: BrowserWindow,
    private active: () => WebContents,
    private open: (url: string) => void,
    private changed: () => void,
    private zoom: ZoomPreferences,
    // A short message over the page, such as "No video on this page".
    private notify: (text: string) => void = () => {},
  ) {}
  // Returns a cleanup for when the page moves to another window.
  attach(page: WebContents) {
    const { on, off } = listeners(page);
    on('did-navigate', () => this.applyZoom(page));
    on('did-navigate-in-page', () => this.applyZoom(page));
    // Chromium emits this only for wheel zoom requests it did not hand to
    // the site. The pointer can be over the unfocused pane in split view.
    on('zoom-changed', (_event, direction) => {
      if (page.isDestroyed() || page.getURL() === SETTINGS_URL) return;
      this.zoomPage(page, direction === 'in' ? 'zoom-in' : 'zoom-out');
    });
    on('ipc-message', (event, channel, direction) => {
      if (
        channel !== 'drift:control-wheel' ||
        page.isDestroyed() ||
        event.senderFrame !== page.mainFrame ||
        !isWebURL(page.getURL()) ||
        (direction !== 'in' && direction !== 'out')
      )
        return;
      this.zoomPage(page, direction === 'in' ? 'zoom-in' : 'zoom-out');
    });
    on('found-in-page', (_event, result) => {
      if (
        this.target === page &&
        this.find &&
        result.requestId === this.request
      ) {
        this.find = {
          ...this.find,
          matches: result.matches,
          active: result.activeMatchOrdinal,
        };
        this.changed();
      }
    });
    on('did-start-navigation', (_event, _url, inPlace, main) => {
      if (main && !inPlace && this.target === page) this.closeFind();
    });
    on('destroyed', () => {
      if (this.target === page) {
        this.target = null;
        this.find = null;
      }
    });
    on('context-menu', (_event, p) => {
      const items: (MenuItemConstructorOptions | MenuItem)[] = [];
      if (isWebURL(p.linkURL))
        items.push(
          { label: 'Open link in new tab', click: () => this.open(p.linkURL) },
          {
            label: 'Copy link address',
            click: () => clipboard.writeText(p.linkURL),
          },
        );
      if (p.mediaType === 'image' && p.hasImageContents)
        items.push({
          label: 'Copy image',
          click: () => page.copyImageAt(p.x, p.y),
        });
      if (p.mediaType === 'image' && isWebURL(p.srcURL))
        items.push({
          label: 'Save image as…',
          click: () => page.downloadURL(p.srcURL),
        });
      if (p.isEditable)
        items.push(
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        );
      else if (p.selectionText)
        items.push({
          label: 'Copy',
          click: () => clipboard.writeText(p.selectionText),
        });
      if (p.mediaType === 'video')
        items.push({
          label: 'Picture in picture',
          click: () => this.action('pip'),
        });
      if (items.length) items.push({ type: 'separator' });
      const extra = this.extraItems(page, p);
      if (extra.length) items.push(...extra, { type: 'separator' });
      items.push(
        { label: 'Find in page', click: () => this.action('find') },
        ...(isWebURL(page.getURL())
          ? [
              {
                label: isTranslated(page.getURL())
                  ? 'Show original page'
                  : 'Translate page',
                click: () => this.action('translate'),
              },
            ]
          : []),
        {
          label: 'Print…',
          click: () => page.print({ silent: false }, this.printed),
        },
        {
          label: 'Inspect element',
          click: () => page.inspectElement(p.x, p.y),
        },
      );
      Menu.buildFromTemplate(items).popup({ window: this.win });
    });
    return off;
  }
  private applyZoom(page: WebContents) {
    const origin = zoomOrigin(page.getURL());
    page.setZoomFactor(
      origin ? (this.zoom.values[origin] ?? this.defaultZoom) : 1,
    );
    this.changed();
  }
  closeFind() {
    if (!this.find && !this.target) return;
    if (this.target && !this.target.isDestroyed())
      this.target.stopFindInPage('clearSelection');
    this.target = null;
    this.find = null;
    this.request = 0;
    this.changed();
  }
  findCommand(command: FindCommand) {
    if (command.type === 'close') {
      this.closeFind();
      this.active().focus();
      return;
    }
    if (!this.find || !this.target || this.target.isDestroyed())
      throw new Error('Find is not open');
    if (command.type === 'query') {
      this.find = { query: command.query, matches: 0, active: 0 };
      this.target.stopFindInPage('clearSelection');
      this.request = command.query
        ? this.target.findInPage(command.query, { findNext: false })
        : 0;
    } else if (this.find.query)
      this.request = this.target.findInPage(this.find.query, {
        forward: command.forward,
        findNext: true,
      });
    this.changed();
  }
  // Closing the print dialog is not a failure; Electron reports it as
  // "Print job canceled" (or "cancelled"), so any cancel wording is ignored.
  private printed = (ok: boolean, reason: string) => {
    if (ok || /cancel/i.test(reason)) return;
    this.error = `Print did not complete: ${reason}`;
    this.changed();
  };
  // Uses Chromium's built-in picture-in-picture window: no extra page or
  // process is created, the video keeps playing from the tab it came from.
  private async pictureInPicture(page: WebContents) {
    try {
      for (const frame of page.mainFrame.framesInSubtree) {
        if (frame.isDestroyed()) continue;
        const result = await frame.executeJavaScript(PIP_SCRIPT, true);
        if (result !== 'none') return;
      }
      this.notify(
        'There is no video on this page to play in picture in picture.',
      );
    } catch {
      this.notify('This video cannot play in picture in picture.');
    }
  }
  private translate(page: WebContents) {
    const url = page.getURL();
    const next = isTranslated(url)
      ? originalURL(url)
      : isWebURL(url)
        ? translateURL(url, translateLanguage(app.getLocale()))
        : null;
    if (next) void page.loadURL(next);
    else this.notify('Only web pages can be translated.');
  }
  action(action: PageAction) {
    const page = this.active();
    if (page.getURL() === SETTINGS_URL && action !== 'fullscreen') return;
    if (action === 'find') {
      this.closeFind();
      this.target = page;
      this.find = { query: '', matches: 0, active: 0 };
      this.changed();
      this.win.webContents.focus();
      this.win.webContents.send('drift:find-focus');
    } else if (action === 'print') page.print({ silent: false }, this.printed);
    else if (action === 'pip') void this.pictureInPicture(page);
    else if (action === 'translate') this.translate(page);
    else if (action === 'fullscreen')
      this.win.setFullScreen(!this.win.isFullScreen());
    else this.zoomPage(page, action);
  }
  private zoomPage(
    page: WebContents,
    action: 'zoom-in' | 'zoom-out' | 'zoom-reset',
  ) {
    const origin = zoomOrigin(page.getURL());
    const previous = page.getZoomFactor();
    const factor =
      action === 'zoom-reset'
        ? origin
          ? this.defaultZoom
          : 1
        : Math.max(
            0.25,
            Math.min(
              3,
              Math.round(
                (previous + (action === 'zoom-in' ? 0.1 : -0.1)) * 100,
              ) / 100,
            ),
          );
    // Keep scrolling beyond either limit from rewriting the profile.
    if (action !== 'zoom-reset' && Math.abs(factor - previous) < 1e-6) return;
    if (origin) {
      const next = { ...this.zoom.values, [origin]: factor };
      if (factor === this.defaultZoom) delete next[origin];
      const keys = Object.keys(next);
      if (keys.length > 2000) delete next[keys[0]];
      try {
        this.zoom.store?.set('zoom', next);
      } catch {
        this.zoom.error = 'Page zoom changed but could not be saved.';
      }
      this.zoom.values = next;
      for (const view of this.win.contentView.children) {
        const target = (view as Electron.WebContentsView).webContents;
        if (
          target &&
          !target.isDestroyed() &&
          zoomOrigin(target.getURL()) === origin
        )
          target.setZoomFactor(factor);
      }
    } else page.setZoomFactor(factor);
    this.changed();
  }
}
