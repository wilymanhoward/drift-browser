import { isolatedPreferences } from './web-preferences';
import { BrowserWindow, type WebContents } from 'electron';

const pending = new WeakSet<BrowserWindow>();
const width = 424;
const html = `<!doctype html><html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Open in another app</title>
<style>
*{box-sizing:border-box}
body{margin:0;padding:12px;font:14px/1.45 'Segoe UI Variable','Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;color:var(--text);user-select:none;overflow:hidden}
main{padding:20px;border-radius:var(--radius);background:var(--sheen) var(--surface);box-shadow:var(--rim),0 0 0 1px var(--hairline),0 4px 12px #0003}
header,footer{display:flex;align-items:center;gap:9px}
header{color:var(--muted);font-weight:600;font-size:13px}
.mark{color:var(--highlight)}
h1{font-size:21px;line-height:1.2;letter-spacing:-.5px;margin:14px 0 7px;font-weight:600}
p{margin:0;color:color-mix(in srgb,var(--text) 78%,var(--muted));overflow-wrap:anywhere}
bdi{font-weight:600;color:var(--text)}
.link{display:flex;gap:10px;align-items:flex-start;padding:11px 12px;margin:15px 0 20px;border-radius:var(--radius);background:var(--input-bg);box-shadow:inset 0 0 0 1px var(--hairline)}
.link svg{flex:none;color:var(--muted);margin-top:1px}
code{font:13px/18px 'Cascadia Mono',Consolas,monospace;overflow-wrap:anywhere;user-select:text;max-height:72px;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--muted) transparent;flex:1;min-width:0}
footer{justify-content:flex-end}
button{font:500 13px/1.2 'Segoe UI Variable','Segoe UI',system-ui,sans-serif;color:inherit;background:var(--input-bg);border:none;border-radius:var(--radius);min-width:86px;height:33px}
button:hover{box-shadow:inset 0 0 0 40px var(--hover)}
button:active{transform:scale(.98)}
button:focus-visible,code:focus-visible{outline:2px solid color-mix(in srgb,var(--highlight) 68%,transparent);outline-offset:2px}
#open{background:var(--highlight);color:light-dark(white,#161617);font-weight:600}
#close{margin:-5px -6px -5px auto;min-width:28px;height:28px;display:grid;place-items:center;background:none}
@media(forced-colors:active){main,button{border:1px solid ButtonText}}
</style></head><body>
<main role="dialog" aria-modal="true" aria-labelledby="title" aria-describedby="request target">
<header><svg class="mark" width="19" height="19" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true"><path d="M2 34a30 30 0 1 1 60 0C33 21 35 46 2 34M3 39C35 51 35 27 61 39A30 30 0 0 1 3 39"/></svg>Drift
<button id="close" aria-label="Close"><svg width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 3l10 10M3 13L13 3"/></svg></button></header>
<h1 id="title">Open in another app?</h1>
<p id="request"><bdi dir="ltr" id="site"></bdi> wants to open this link.</p>
<div class="link"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3h7v7M21 3 10 14M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/></svg><code dir="ltr" id="target"></code></div>
<footer><button id="cancel">Cancel</button><button id="open">Open</button></footer>
</main></body></html>`;

// A temporary modal keeps web pages out of the approval UI. No preload or
// browser IPC is exposed, and closing the window never implies consent.
export async function confirmExternalLink(
  parent: BrowserWindow,
  page: WebContents,
  origin: string,
  target: string,
  css: string,
) {
  if (parent.isDestroyed() || page.isDestroyed() || pending.has(parent))
    return false;
  const prompt = new BrowserWindow({
    parent,
    modal: true,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    width,
    height: 300,
    webPreferences: {
      ...isolatedPreferences,
      session: parent.webContents.session,
      devTools: false,
    },
  });
  pending.add(parent);
  const dismiss = () => {
    if (!prompt.isDestroyed()) prompt.destroy();
  };
  prompt.webContents.once('render-process-gone', dismiss);
  const closed = new Promise<false>((resolve) =>
    prompt.once('closed', () => resolve(false)),
  );
  page.once('destroyed', dismiss);
  page.once('did-start-navigation', dismiss);
  parent.once('closed', dismiss);
  try {
    const contents = prompt.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
    await contents.loadURL(
      'data:text/html;charset=utf-8,' + encodeURIComponent(html),
    );
    await contents.insertCSS(css);
    // Keep untrusted strings out of the HTML and strip directional overrides.
    const link = target.replace(/[\u202a-\u202e\u2066-\u2069]/gi, '\uFFFD');
    const height: number = await contents.executeJavaScript(`
      document.getElementById('site').textContent=${JSON.stringify(origin)};
      document.getElementById('target').textContent=${JSON.stringify(link.length > 300 ? link.slice(0, 300) + '…' : link)};
      window.decision=new Promise(resolve=>{
        document.getElementById('cancel').onclick=document.getElementById('close').onclick=()=>resolve(false);
        document.getElementById('open').onclick=()=>resolve(true);
        document.onkeydown=e=>{if(e.key==='Escape')resolve(false)};
      });
      document.getElementById('cancel').focus();
      Math.ceil(document.body.getBoundingClientRect().height)
    `);
    const { x, y, width: w, height: h } = parent.getContentBounds();
    prompt.setBounds({
      x: Math.round(x + (w - width) / 2),
      y: Math.round(y + (h - height) / 2),
      width,
      height,
    });
    prompt.show();
    const result = await Promise.race([
      closed,
      contents.executeJavaScript('window.decision'),
    ]);
    return result === true && !prompt.isDestroyed() && !page.isDestroyed();
  } catch {
    return false;
  } finally {
    page.removeListener('destroyed', dismiss);
    page.removeListener('did-start-navigation', dismiss);
    parent.removeListener('closed', dismiss);
    dismiss();
    pending.delete(parent);
  }
}
