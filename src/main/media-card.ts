import { isolatedPreferences } from './web-preferences';
import { WebContentsView, nativeImage } from 'electron';
import { readImageBody } from './image-body';
import type { BrowserWindow, WebContents, WebFrameMain } from 'electron';
import type { TabCardAnchor } from '../shared/browser';

export interface MediaStatus {
  position: number;
  duration: number;
  paused: boolean;
  title: string;
  artist: string;
  artwork: string;
}
export type MediaAction =
  { type: 'toggle' | 'next' | 'prev' } | { type: 'seek'; time: number };

// The page's own player controls, tried before falling back to the element.
const NEXT =
  '.ytp-next-button, [data-testid="control-button-skip-forward"], button[aria-label^="Next" i], button[aria-label^="Skip forward" i]';
const PREV =
  '.ytp-prev-button, [data-testid="control-button-skip-back"], button[aria-label^="Previous" i], button[aria-label^="Skip back" i]';

// The element making the sound: playing and audible first.
const PICK = `const all = [...document.querySelectorAll('video, audio')].filter((m) => m.duration > 0 || m.currentTime > 0);
const score = (m) => (m.paused ? 0 : 4) + (m.muted || m.volume === 0 ? 0 : 2) + (m.currentTime > 0 ? 1 : 0);
const m = all.sort((a, b) => score(b) - score(a))[0];`;
const STATUS = `(() => { ${PICK}
if (!m) return null;
const meta = navigator.mediaSession && navigator.mediaSession.metadata;
const art = meta && meta.artwork && meta.artwork.length ? meta.artwork[meta.artwork.length - 1].src : '';
return { score: score(m), position: m.currentTime, duration: isFinite(m.duration) ? m.duration : 0, paused: m.paused, title: meta ? meta.title : '', artist: meta ? meta.artist : '', artwork: art };
})()`;
function actionCode(action: MediaAction) {
  const body =
    action.type === 'seek'
      ? `m.currentTime = Math.max(0, Math.min(${action.time}, isFinite(m.duration) ? m.duration : ${action.time}));`
      : action.type === 'next'
        ? `const b = document.querySelector(${JSON.stringify(NEXT)}); if (b) b.click(); else if (isFinite(m.duration)) m.currentTime = m.duration;`
        : action.type === 'prev'
          ? `if (m.currentTime > 3) m.currentTime = 0; else { const b = document.querySelector(${JSON.stringify(PREV)}); if (b) b.click(); else m.currentTime = 0; }`
          : `if (m.paused) void m.play().catch(() => {}); else m.pause();`;
  return `(() => { ${PICK} if (m) { ${body} } })()`;
}

// What a page reports is untrusted: numbers and short strings only.
function clean(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const o = value as Record<string, unknown>;
  const num = (x: unknown) =>
    typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0;
  const str = (x: unknown, n: number) =>
    typeof x === 'string' ? x.slice(0, n) : '';
  return {
    score: num(o.score),
    status: {
      position: num(o.position),
      duration: num(o.duration),
      paused: o.paused === true,
      title: str(o.title, 200),
      artist: str(o.artist, 200),
      artwork: str(o.artwork, 2048),
    },
  };
}
// The frame holding the page's main player (YouTube embeds live in iframes).
async function best(page: WebContents) {
  if (page.isDestroyed()) return null;
  let top: { frame: WebFrameMain; score: number; status: MediaStatus } | null =
    null;
  for (const frame of page.mainFrame.framesInSubtree) {
    const found = clean(
      await frame.executeJavaScript(STATUS, true).catch(() => null),
    );
    if (found && (!top || found.score > top.score)) top = { frame, ...found };
  }
  return top;
}
export async function mediaStatus(page: WebContents) {
  return (await best(page))?.status ?? null;
}
export async function mediaAction(page: WebContents, action: MediaAction) {
  const found = await best(page);
  await found?.frame
    .executeJavaScript(actionCode(action), true)
    .catch(() => {});
}
// The page's cover art, fetched through its own session and shrunk, so the
// card only ever shows a small data: image.
async function mediaArtwork(page: WebContents, url: string) {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const response = await page.session.fetch(url, {
      signal: AbortSignal.timeout(8000),
    });
    const bytes = await readImageBody(response, 4 * 1024 * 1024);
    if (bytes) {
      const image = nativeImage.createFromBuffer(bytes);
      if (!image.isEmpty()) {
        const { width, height } = image.getSize();
        if (Math.max(width, height) <= 128) return image.toDataURL();
        return image
          .resize(
            width >= height
              ? { width: 128, quality: 'good' }
              : { height: 128, quality: 'good' },
          )
          .toDataURL();
      }
    }
  } catch {
    // Fall back to the site's icon.
  }
  return null;
}

const WIDTH = 300;
const NEAR = 4;
const FAR = 30;
const TOP = 8;
const BOTTOM = 38;
const GAP = 6;
const HEIGHT = 132;
const ICON = (d: string) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">${d}</svg>`;
const PREV_ICON = ICON('<path d="M6 5h2v14H6zM20 5v14L9 12z"/>');
const NEXT_ICON = ICON('<path d="M16 5h2v14h-2zM4 5v14l11-7z"/>');
const PLAY_ICON = ICON('<path d="M7 4v16l13-8z"/>');
const PAUSE_ICON = ICON('<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>');

const CARD_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style id="theme"></style><style>
*{box-sizing:border-box}
html,body{margin:0;background:transparent;overflow:hidden}
body{font:12px/1.35 -apple-system,BlinkMacSystemFont,'Segoe UI Variable','Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;color:var(--text);-webkit-font-smoothing:antialiased;padding:${TOP}px ${FAR}px ${BOTTOM}px ${NEAR}px;user-select:none;cursor:default}
body.right{padding:${TOP}px ${NEAR}px ${BOTTOM}px ${FAR}px}
.card{width:${WIDTH}px;height:${HEIGHT}px;padding:14px 16px 10px;border-radius:var(--radius);background:var(--surface);border:.5px solid var(--hairline);box-shadow:0 1px 2px #0000001a,0 10px 28px #0000002e;display:grid;grid-template-rows:auto auto auto;align-content:space-between}
body.dark .card{box-shadow:inset 0 .5px 0 #ffffff1a,0 1px 2px #00000066,0 8px 22px #0000008c}
.card.enter{animation:enter 140ms cubic-bezier(.33,1,.68,1)}
@keyframes enter{from{opacity:0;transform:translateX(-4px) scale(.98)}}
@media (prefers-reduced-motion:reduce){.card.enter{animation:none}}
.top{display:flex;gap:12px;align-items:center;min-width:0}
.art{width:40px;height:40px;flex:none;border-radius:var(--radius);background:var(--input-bg) center/cover no-repeat;display:grid;place-items:center;font-size:16px;color:var(--muted)}
.art img{width:18px;height:18px}
.text{min-width:0;display:grid;gap:2px}
.title{font-size:12.5px;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.artist{color:var(--muted);font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bar{display:grid;gap:3px}
input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:12px;margin:0;background:transparent;cursor:pointer;--p:0%}
input[type=range]::-webkit-slider-runnable-track{height:2px;border-radius:1px;background:linear-gradient(to right,var(--text) var(--p),color-mix(in srgb,var(--text) 16%,transparent) var(--p))}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:9px;height:9px;margin-top:-3.5px;border-radius:50%;background:var(--text);transform:scale(0);transition:transform 120ms ease}
input[type=range]:hover::-webkit-slider-thumb,input[type=range]:active::-webkit-slider-thumb,input[type=range]:focus-visible::-webkit-slider-thumb{transform:scale(1)}
input[type=range]:disabled{cursor:default}
input[type=range]:focus{outline:none}
.time{display:flex;justify-content:space-between;color:var(--muted);font-size:10.5px;font-variant-numeric:tabular-nums}
.controls{display:flex;justify-content:center;align-items:center;gap:18px}
button{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:var(--radius);background:transparent;color:var(--text);opacity:.6;cursor:pointer;transition:opacity 120ms}
button:hover{opacity:1}
button.main{opacity:.9}
button.main svg{width:20px;height:20px}
button:focus-visible{opacity:1;outline:1.5px solid var(--text);outline-offset:1px}
</style></head><body><div class="card" id="card">
<div class="top"><div class="art" id="art"></div><div class="text"><div class="title" id="title"></div><div class="artist" id="artist"></div></div></div>
<div class="bar"><input type="range" id="seek" min="0" max="0" step="0.1" value="0" aria-label="Position"><div class="time"><span id="now">0:00</span><span id="end">0:00</span></div></div>
<div class="controls"><button id="prev" aria-label="Previous">${PREV_ICON}</button><button id="toggle" class="main" aria-label="Pause">${PAUSE_ICON}</button><button id="next" aria-label="Next">${NEXT_ICON}</button></div>
</div><script>
let queue = [], waiter = null, dragging = false;
const emit = (a) => { if (waiter) { const w = waiter; waiter = null; w(a); } else queue.push(a); };
window.next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => { waiter = r; });
window.flush = () => { queue = []; if (waiter) { const w = waiter; waiter = null; w(null); } };
const $ = (id) => document.getElementById(id);
const time = (s) => { s = Math.floor(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? h + ':' + String(m).padStart(2, '0') + ':' + x : m + ':' + x; };
const card = $('card');
card.addEventListener('mouseenter', () => emit({ type: 'enter' }));
card.addEventListener('mouseleave', () => emit({ type: 'leave' }));
$('prev').onclick = () => emit({ type: 'prev' });
$('next').onclick = () => emit({ type: 'next' });
$('toggle').onclick = () => emit({ type: 'toggle' });
const fill = () => { const s = $('seek'); s.style.setProperty('--p', (+s.max ? (+s.value / +s.max) * 100 : 0) + '%'); };
$('seek').addEventListener('input', () => { dragging = true; $('now').textContent = time(+$('seek').value); fill(); });
$('seek').addEventListener('change', () => { dragging = false; emit({ type: 'seek', time: +$('seek').value }); });
window.update = (d) => {
  if (d.theme != null) { $('theme').textContent = d.theme; document.body.classList.toggle('dark', d.dark); document.body.classList.toggle('right', d.side === 'right'); }
  if (d.animate) { card.classList.remove('enter'); void card.offsetWidth; card.classList.add('enter'); }
  $('title').textContent = d.title; $('artist').textContent = d.artist;
  if ('artwork' in d) {
    const art = $('art');
    art.replaceChildren();
    art.style.backgroundImage = d.artwork ? 'url("' + d.artwork + '")' : '';
    if (!d.artwork && d.favicon) { const img = document.createElement('img'); img.src = d.favicon; img.alt = ''; art.append(img); }
    else if (!d.artwork) art.textContent = '\\u266A';
  }
  $('toggle').innerHTML = d.paused ? ${JSON.stringify(PLAY_ICON)} : ${JSON.stringify(PAUSE_ICON)};
  $('toggle').setAttribute('aria-label', d.paused ? 'Play' : 'Pause');
  const seek = $('seek');
  seek.max = String(d.duration); seek.disabled = !d.duration;
  $('end').textContent = d.duration ? time(d.duration) : '--:--';
  if (!dragging) { seek.value = String(d.position); $('now').textContent = time(d.position); }
  fill();
};
</script></body></html>`;

interface MediaSource {
  tab(
    id: string,
  ): { title: string; url: string; favicon: string | null } | null;
  page(id: string): WebContents | null;
  toggle(id: string): void;
}

// The controls beside the sidebar's now-playing disc: cover, title, a
// timeline to drag, previous, play/pause and next. Its own view, since
// pages cover the sidebar's renderer.
export class MediaCard {
  private view: WebContentsView | null = null;
  private loaded: Promise<unknown> | null = null;
  private version = 0;
  private tabId: string | null = null;
  private held = false;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private pollTimer?: ReturnType<typeof setTimeout>;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private cover?: { url: string; data: Promise<string | null> };
  private sentImage?: string | null;
  constructor(
    private win: BrowserWindow,
    private theme: () => { css: string; dark: boolean },
    private side: () => 'left' | 'right',
    private source: MediaSource,
  ) {}
  private ensure() {
    if (this.view && !this.view.webContents.isDestroyed()) return this.view;
    const view = new WebContentsView({
      webPreferences: {
        ...isolatedPreferences,
      },
    });
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    const page = view.webContents;
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.on('will-navigate', (event) => event.preventDefault());
    this.loaded = page
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(CARD_HTML)}`)
      .catch(() => undefined);
    this.view = view;
    return view;
  }
  async show(anchor: TabCardAnchor) {
    clearTimeout(this.hideTimer);
    if (this.tabId === anchor.id) return;
    if (this.tabId) this.hide();
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    const version = ++this.version;
    const view = this.ensure();
    await this.loaded;
    if (version !== this.version || this.win.isDestroyed()) return;
    const side = this.side();
    const [width, height] = this.win.getContentSize();
    const total = WIDTH + NEAR + FAR;
    const tall = HEIGHT + TOP + BOTTOM;
    const x =
      side === 'left'
        ? anchor.edge + GAP - NEAR
        : anchor.edge - GAP + NEAR - total;
    view.setBounds({
      x: Math.max(0, Math.min(Math.round(x), width - total)),
      y: Math.round(
        Math.max(0, Math.min(anchor.top - HEIGHT / 2, height - tall)),
      ),
      width: total,
      height: tall,
    });
    this.tabId = anchor.id;
    this.held = false;
    if (!(await this.refresh(version, true))) return;
    this.win.contentView.addChildView(view);
    view.setVisible(true);
    this.poll(version);
    void this.listen(version, view.webContents);
  }
  private poll(version: number) {
    this.pollTimer = setTimeout(async () => {
      if (await this.refresh(version, false)) this.poll(version);
    }, 500);
  }
  // Sends the latest playback state to the card; false once there is none.
  private async refresh(version: number, first: boolean) {
    const id = this.tabId;
    const tab = id ? this.source.tab(id) : null;
    const page = id ? this.source.page(id) : null;
    const status = page ? await mediaStatus(page).catch(() => null) : null;
    if (version !== this.version) return false;
    if (!tab || !page || !status) {
      this.hide();
      return false;
    }
    // Keep only this card's current cover. A slow fetch can span several
    // seeks, and cached artwork must never cross profiles or tabs.
    if (this.cover?.url !== status.artwork)
      this.cover = {
        url: status.artwork,
        data: mediaArtwork(page, status.artwork),
      };
    const artwork = await this.cover.data;
    if (version !== this.version || !this.view) return false;
    const image = artwork || tab.favicon;
    let site = tab.url;
    try {
      site = new URL(tab.url).hostname.replace(/^www\./, '');
    } catch {
      /* Keeps the raw address. */
    }
    const payload = {
      ...(first && this.initialStyle()),
      title: status.title || tab.title,
      artist: status.artist || site,
      ...(this.sentImage !== image && {
        artwork,
        favicon: artwork ? null : tab.favicon,
      }),
      paused: status.paused,
      position: status.position,
      duration: status.duration,
    };
    try {
      await this.view.webContents.executeJavaScript(
        `window.update(${JSON.stringify(payload)})`,
      );
    } catch {
      if (version === this.version) this.hide();
      return false;
    }
    if (version === this.version) this.sentImage = image;
    return version === this.version;
  }
  private initialStyle() {
    const { css, dark } = this.theme();
    return { theme: css, dark, side: this.side(), animate: true };
  }
  private async listen(version: number, page: WebContents) {
    while (version === this.version && !page.isDestroyed()) {
      const action: unknown = await page
        .executeJavaScript('window.next()')
        .catch(() => null);
      if (version !== this.version || !action || typeof action !== 'object')
        return;
      const { type, time } = action as { type?: unknown; time?: unknown };
      const id = this.tabId;
      const target = id ? this.source.page(id) : null;
      if (type === 'enter') {
        this.held = true;
        clearTimeout(this.hideTimer);
      } else if (type === 'leave') {
        this.held = false;
        this.leave();
      } else if (id && type === 'toggle') this.source.toggle(id);
      else if (target && (type === 'next' || type === 'prev'))
        await mediaAction(target, { type });
      else if (
        target &&
        type === 'seek' &&
        typeof time === 'number' &&
        Number.isFinite(time)
      )
        await mediaAction(target, { type: 'seek', time: Math.max(0, time) });
      if (type !== 'enter' && type !== 'leave')
        void this.refresh(version, false);
    }
  }
  // The pointer left the disc or the card: it closes unless the pointer
  // reaches the card in time.
  leave() {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (!this.held) this.hide();
    }, 300);
  }
  hide() {
    ++this.version;
    clearTimeout(this.hideTimer);
    clearTimeout(this.pollTimer);
    this.tabId = null;
    this.cover = undefined;
    this.sentImage = undefined;
    this.held = false;
    if (!this.view || this.idleTimer) return;
    this.idleTimer = setTimeout(() => this.dispose(), 5000);
    if (this.view && !this.view.webContents.isDestroyed()) {
      this.view.setVisible(false);
      void this.view.webContents
        .executeJavaScript('window.flush()')
        .catch(() => {});
    }
  }
  dispose() {
    this.hide();
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (this.view && !this.win.isDestroyed())
      this.win.contentView.removeChildView(this.view);
    if (this.view && !this.view.webContents.isDestroyed())
      this.view.webContents.close();
    this.view = null;
    this.loaded = null;
  }
}
