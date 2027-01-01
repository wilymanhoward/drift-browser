import { floatingStyle, closeButton } from './popup-style';
import { isolatedPreferences } from './web-preferences';
import { WebContentsView } from 'electron';
import type { BrowserWindow, Rectangle } from 'electron';

const WIDTH = 300;
// Room around the card for its shadow.
const PAD = 14;

// "Restore tabs?", offered at the top right when Drift opened a new tab
// instead of the last session, as Brave and Chrome do. A transparent view of
// its own, like the download popup, since nothing in the renderer can sit
// over a page.
const POPUP_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style id="theme"></style><style>
${floatingStyle}
body{padding:${PAD}px}
.card{width:${WIDTH}px;padding:12px}
.head{align-items:flex-start}
.head>svg{margin-top:1px}
.close{margin:-4px -4px 0 0}
.actions{margin-top:12px}
.text{flex:1;display:grid;gap:2px}
.title{font-weight:600}
.detail{color:var(--muted);font-size:12px}
</style></head><body><div class="card" role="dialog" aria-labelledby="title">
<div class="head"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
<div class="text"><span class="title" id="title">Restore tabs?</span><span class="detail" id="detail"></span></div>
${closeButton}</div>
<div class="actions"><button class="text-button" id="dismiss">Not now</button><button class="text-button primary" id="restore">Restore</button></div>
</div><script>
let pick = null, timer = 0;
const choose = (value) => { clearTimeout(timer); const done = pick; pick = null; if (done) done(value); };
window.choice = () => new Promise((resolve) => { pick = resolve; });
// It goes by itself after a while, but never from under the mouse.
const later = () => { clearTimeout(timer); timer = setTimeout(() => choose('close'), 30000); };
document.body.onmouseenter = () => clearTimeout(timer);
document.body.onmouseleave = later;
document.getElementById('close').onclick = () => choose('close');
document.getElementById('dismiss').onclick = () => choose('close');
document.getElementById('restore').onclick = () => choose('restore');
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') choose('close'); });
window.render = (d) => {
  document.getElementById('theme').textContent = d.theme;
  document.body.classList.toggle('dark', d.dark);
  document.getElementById('detail').textContent = d.detail;
  later();
  return Math.ceil(document.querySelector('.card').getBoundingClientRect().height);
};
</script></body></html>`;

// Resolves true when the user chooses Restore.
export async function askToRestore(
  win: BrowserWindow,
  detail: string,
  page: Rectangle,
  theme: { css: string; dark: boolean },
): Promise<boolean> {
  const view = new WebContentsView({
    webPreferences: {
      ...isolatedPreferences,
    },
  });
  view.setBackgroundColor('#00000000');
  const contents = view.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event) => event.preventDefault());
  try {
    await contents.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(POPUP_HTML)}`,
    );
    const height = await contents.executeJavaScript(
      `window.render(${JSON.stringify({ detail, theme: theme.css, dark: theme.dark })})`,
    );
    if (win.isDestroyed()) return false;
    const total = WIDTH + PAD * 2;
    const [winWidth] = win.getContentSize();
    view.setBounds({
      x: Math.round(
        Math.max(
          0,
          Math.min(page.x + page.width - total + PAD - 12, winWidth - total),
        ),
      ),
      y: Math.round(Math.max(0, page.y + 8 - PAD)),
      width: total,
      height: (typeof height === 'number' ? height : 110) + PAD * 2,
    });
    win.contentView.addChildView(view);
    const closed = new Promise<string>((resolve) =>
      win.once('closed', () => resolve('close')),
    );
    const action = await Promise.race([
      contents.executeJavaScript('window.choice()') as Promise<string>,
      closed,
    ]);
    return action === 'restore';
  } catch {
    return false;
  } finally {
    if (!win.isDestroyed()) win.contentView.removeChildView(view);
    if (!contents.isDestroyed()) contents.close();
  }
}
