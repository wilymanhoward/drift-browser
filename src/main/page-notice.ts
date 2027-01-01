import { floatingStyle, closeButton } from './popup-style';
import { isolatedPreferences } from './web-preferences';
import { WebContentsView } from 'electron';
import type { BrowserWindow, Rectangle } from 'electron';

const WIDTH = 360;
// Room around the card for its shadow.
const PAD = 14;

// A short message at the top of the page that Drift writes, not the site:
// "example.com is now full screen", "Pop-up blocked". A transparent view of
// its own, as the download popup is, since nothing in the renderer can sit
// over a page (or over a page in full screen).
const NOTICE_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style id="theme"></style><style>
${floatingStyle}
body{padding:${PAD}px}
.card{width:${WIDTH}px;padding:8px 8px 8px 14px}
.card{display:flex;align-items:center;gap:10px}
.action{flex:none}
.text{flex:1;min-width:0;overflow-wrap:anywhere}
</style></head><body><div class="card" role="status">
<span class="text" id="text"></span><button class="action text-button" id="action"></button>${closeButton}
</div><script>
let pick = null, timer = 0, wait = 4000;
const choose = (value) => { clearTimeout(timer); const done = pick; pick = null; if (done) done(value); };
window.choice = () => new Promise((resolve) => { pick = resolve; });
// It goes by itself after a while, but never from under the mouse.
const later = () => { clearTimeout(timer); timer = setTimeout(() => choose('close'), wait); };
document.body.onmouseenter = () => clearTimeout(timer);
document.body.onmouseleave = later;
document.getElementById('close').onclick = () => choose('close');
document.getElementById('action').onclick = () => choose('action');
window.render = (d) => {
  choose('replaced');
  document.getElementById('theme').textContent = d.theme;
  document.body.classList.toggle('dark', d.dark);
  document.getElementById('text').textContent = d.text;
  const action = document.getElementById('action');
  action.hidden = !d.action; action.textContent = d.action || '';
  wait = d.wait;
  const card = document.querySelector('.card');
  card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
  later();
  return Math.ceil(card.getBoundingClientRect().height);
};
</script></body></html>`;

export interface Notice {
  text: string;
  // A button, such as "Open" for a blocked pop-up.
  action?: { label: string; run: () => void };
  // How long it stays, in milliseconds.
  wait?: number;
}

export class PageNotice {
  private view: WebContentsView | null = null;
  private loaded: Promise<unknown> | null = null;
  private current = 0;
  constructor(private win: BrowserWindow) {}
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
      .loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(NOTICE_HTML)}`,
      )
      .catch(() => undefined);
    this.view = view;
    return view;
  }
  // Centered at the top of `page`, in window coordinates.
  async show(
    notice: Notice,
    page: Rectangle,
    theme: { css: string; dark: boolean },
  ) {
    const id = ++this.current;
    const view = this.ensure();
    await this.loaded;
    if (id !== this.current || this.win.isDestroyed()) return;
    let height: unknown;
    try {
      height = await view.webContents.executeJavaScript(
        `window.render(${JSON.stringify({ text: notice.text, action: notice.action?.label ?? '', wait: notice.wait ?? 4000, theme: theme.css, dark: theme.dark })})`,
      );
    } catch {
      return;
    }
    if (id !== this.current || this.win.isDestroyed()) return;
    const [winWidth] = this.win.getContentSize();
    const total = WIDTH + PAD * 2;
    const tall = (typeof height === 'number' ? height : 48) + PAD * 2;
    view.setBounds({
      x: Math.round(
        Math.max(
          0,
          Math.min(page.x + (page.width - total) / 2, winWidth - total),
        ),
      ),
      y: Math.round(Math.max(0, page.y + 8 - PAD)),
      width: total,
      height: tall,
    });
    // Adding it again brings it above pages opened since.
    this.win.contentView.addChildView(view);
    view.setVisible(true);
    let choice: unknown;
    try {
      choice = await view.webContents.executeJavaScript('window.choice()');
    } catch {
      choice = 'close';
    }
    if (id !== this.current) return;
    if (choice === 'action') notice.action?.run();
    this.hide();
  }
  hide() {
    ++this.current;
    if (this.view && !this.view.webContents.isDestroyed())
      this.view.setVisible(false);
  }
}
