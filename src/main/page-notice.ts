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
*{box-sizing:border-box}
html,body{margin:0;background:transparent;overflow:hidden}
body{font:13px/1.35 'Segoe UI Variable','Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;color:var(--text);-webkit-font-smoothing:antialiased;padding:${PAD}px}
.card{width:${WIDTH}px;display:flex;align-items:center;gap:10px;padding:8px 8px 8px 14px;border-radius:var(--radius);background:var(--surface);border:.5px solid var(--hairline);box-shadow:inset 0 .5px 0 var(--glass-edge),0 1px 2px #0000001a,0 8px 22px #241f172e;animation:enter .16s ease-out}
body.dark .card{box-shadow:inset 0 .5px 0 #ffffff1a,0 1px 2px #00000066,0 8px 22px #0000008c}
@keyframes enter{from{opacity:0;transform:translateY(-4px) scale(.98)}}
@media (prefers-reduced-motion:reduce){.card{animation:none}}
.text{flex:1;min-width:0;overflow-wrap:anywhere}
button{font:inherit;color:inherit;border:0;margin:0;cursor:default;background:transparent}
button:focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 75%,transparent);outline-offset:-2px}
.action{flex:none;min-height:30px;padding:5px 12px;border-radius:var(--radius);background:var(--input-bg);font-weight:500}
.action:hover{background:color-mix(in srgb,var(--input-bg),var(--text) 6%)}
.close{flex:none;display:grid;place-items:center;width:24px;height:24px;border-radius:var(--radius);color:var(--muted)}
.close:hover{background:var(--hover);color:var(--text)}
</style></head><body><div class="card" role="status">
<span class="text" id="text"></span><button class="action" id="action"></button><button class="close" id="close" aria-label="Close">✕</button>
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
