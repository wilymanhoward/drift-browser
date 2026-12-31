import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Bookmark } from '../shared/browser';
import { DEFAULT_SETTINGS, searchTemplate, themeCSS } from '../shared/settings';
import type { Settings } from '../shared/settings';
const GREETINGS = [
  ['Good ', 'morning.'],
  ['One step at a ', 'time.'],
  ['What are we ', 'exploring?'],
  ['What are you ', 'curious about?'],
  ['A fresh ', 'start.'],
  ['Where shall we ', 'begin?'],
  ['Where are you ', 'headed?'],
  ['What caught your ', 'interest?'],
  ['Take a ', 'breath.'],
  ['What are you ', 'reading?'],
  ['What are you looking ', 'for?'],
  ['What would you like to ', 'find?'],
];
let lastGreeting = -1;
function escapeHTML(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ]!,
  );
}
// Drawn inline because the page's CSP allows no image or font requests
// beyond its own assets.
const GEAR =
  '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
// The cut through the sun follows the wave in Drift's application icon.
const SUN =
  '<svg aria-hidden="true" class="sun" viewBox="0 0 64 64" fill="currentColor"><path d="M2 34a30 30 0 1 1 60 0C33 21 35 46 2 34M3 39C35 51 35 27 61 39A30 30 0 0 1 3 39"/></svg>';
const SHORE = `<div class="shore" aria-hidden="true">
<svg class="coast" viewBox="0 0 1440 240" preserveAspectRatio="none" fill="currentColor">
  <path opacity=".09" d="M0 30Q55 35 112 62T250 84C330 89 349 109 427 113S533 123 674 129H0ZM1440 66C1332 74 1348 105 1254 109S1180 125 1127 129H1440Z"/>
  <path opacity=".14" d="M0 77C93 75 144 119 230 120S356 141 509 144H0ZM1440 100C1350 104 1373 123 1311 126S1255 140 1184 142H1440Z"/>
  <path opacity=".19" d="M0 111C126 121 109 150 221 154L373 162H0ZM1440 125C1358 136 1329 151 1234 153L1130 159H1440Z"/>
  <path opacity=".31" d="M0 139Q53 147 108 167L235 187 0 185ZM1440 145C1369 157 1403 174 1249 182L1218 185H1440Z"/>
</svg></div>`;
const TABS =
  '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M10 9v11"/></svg>';
const BOOKMARK =
  '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M5 21V5q0-2 2-2h10q2 0 2 2v16l-7-4z"/></svg>';
const ARROW =
  '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V4M5 11l7-7 7 7"/></svg>';
function motionAttribute(mode: Settings['visualMode']) {
  return mode === 'appearance' || mode === 'balance'
    ? ' data-motion="' + mode + '"'
    : '';
}
function welcomeHTML(
  token: string,
  name: string,
  mode: Settings['visualMode'],
) {
  return `<!doctype html><html lang="en"${motionAttribute(mode)}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Welcome to Drift</title><link rel="stylesheet" href="/newtab.css"><link rel="stylesheet" href="/welcome.css"><script defer src="/welcome.js"></script></head>
  <body>${SHORE}<main class="welcome">
    <form action="drift://newtab/welcome" method="post" autocomplete="off">
      <input type="hidden" name="token" value="${escapeHTML(token)}">
      <input type="hidden" name="action" value="save">
      <section id="intro" aria-label="Step 1 of 2">
        ${SUN}
        <h1>Welcome to Drift</h1>
        <label for="name">What should we call you?</label>
        <input id="name" name="name" maxlength="48" value="${escapeHTML(name)}" placeholder="Your name (optional)" aria-describedby="privacy" autocomplete="off" autofocus>
        <p id="privacy">Your name stays on this device. Change it in Settings → Profile.</p>
        <div class="welcome-actions"><button class="skip" type="button">Skip</button><button class="begin">Continue <span aria-hidden="true">→</span></button></div>
      </section>
      <section id="guide" aria-label="Step 2 of 2" hidden>
        ${SUN}
        <h2 tabindex="-1">Ask from the search bar</h2>
        <p>Press <kbd>Ctrl + L</kbd>, type a command and your question, then press <kbd>Enter</kbd>.</p>
        <div class="examples">
          <p><code>/claude</code> Why do the tides change?</p>
          <p><code>/gpt</code> Plan a weekend by the sea</p>
        </div>
        <p>Use <kbd>Shift + Enter</kbd> to share the current page’s text and address with the service you choose.</p>
        <div class="welcome-actions"><button class="back" type="button">Back</button><button class="begin">Get started <span aria-hidden="true">→</span></button></div>
      </section>
      <div class="progress" aria-hidden="true"><i></i><i></i></div>
    </form>
  </main></body></html>`;
}
export function newTabHTML(
  bookmarks: Bookmark[],
  settings = DEFAULT_SETTINGS,
  icon: (url: string) => string | null = () => null,
  // A per-run secret only this page can read; it proves a post came from it.
  token = '',
  privateWindow = false,
  name = '',
): string {
  lastGreeting =
    lastGreeting < 0
      ? 0
      : (lastGreeting +
          1 +
          Math.floor(Math.random() * (GREETINGS.length - 1))) %
        GREETINGS.length;
  const hour = new Date().getHours();
  const [greeting, accent] =
    lastGreeting === 0 && hour >= 12
      ? ['Good ', hour < 18 ? 'afternoon.' : 'evening.']
      : GREETINGS[lastGreeting];
  const ending =
    name && !privateWindow
      ? accent.slice(0, -1) + ', ' + name + accent.slice(-1)
      : accent;
  const tiles = bookmarks
    .slice(0, 8)
    .map((item) => {
      const letter = ([...item.title.trim()][0] || '•').toUpperCase();
      // The site's icon when Drift has seen it, its first letter until then.
      const image = icon(item.url);
      const mark = image
        ? `<span class="tile-icon has-image" aria-hidden="true"><img src="${escapeHTML(image)}" alt=""></span>`
        : `<span class="tile-icon" aria-hidden="true">${escapeHTML(letter)}</span>`;
      return `<a class="tile" href="${escapeHTML(item.url)}">${mark}<span class="tile-name">${escapeHTML(item.title)}</span></a>`;
    })
    .join('');
  const favorites = `${tiles}<a class="tile add" href="drift://newtab/?add-site"><span class="tile-icon" aria-hidden="true">+</span><span class="tile-name">Add site</span></a>`;
  return `<!doctype html><html lang="en"${motionAttribute(settings.visualMode)} data-glass="${settings.glassEffect && settings.visualMode !== 'performance'}" data-background="${settings.homeBackground}" data-search="${escapeHTML(searchTemplate(settings))}" data-token="${escapeHTML(token)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>New tab</title><link rel="stylesheet" href="/newtab.css"><script defer src="/newtab.js"></script></head><body>${settings.homeBackground === 'horizon' ? SHORE : ''}<a class="gear" href="drift://newtab/?settings" aria-label="Settings" title="Customize new tab">${GEAR}</a><main>
    ${privateWindow ? '<p class="private">Private window</p>' : ''}
    <h1 class="greeting">${SUN}${escapeHTML(greeting)}<em>${escapeHTML(ending)}</em></h1>
    <form id="search" role="search">
      <label class="sr-only" for="query">Search or enter an address</label>
      <span class="query-field"><span class="query-mirror" aria-hidden="true"></span><input id="query" placeholder="Search or enter an address" autocomplete="off" spellcheck="false"></span>
      <div class="actions">
        <a href="drift://newtab/?tabs" title="Search tabs">${TABS}Tabs</a>
        <a href="drift://newtab/?bookmarks">${BOOKMARK}Bookmarks</a>
        <button type="submit" aria-label="Go" title="Go">${ARROW}</button>
      </div>
    </form>
    <p role="alert" id="error"></p>
    <section class="favorites" aria-labelledby="favorites-title"><h2 class="sr-only" id="favorites-title">Favourites</h2><nav aria-label="Favourite sites">${favorites}</nav></section>
  </main></body></html>`;
}
export async function newTabResponse(
  url: string,
  bookmarks: Bookmark[],
  settings: Settings = DEFAULT_SETTINGS,
  dark = false,
  nativeGlass = false,
  icon?: (url: string) => string | null,
  token = '',
  privateWindow = false,
  name = '',
  welcomeToken?: string,
): Promise<Response> {
  const parsed = new URL(url);
  const headers = {
    'Content-Security-Policy':
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; font-src 'self'; base-uri 'none'; form-action 'self' https: http:; object-src 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
  };
  if (
    parsed.protocol !== 'drift:' ||
    !['newtab', 'settings'].includes(parsed.hostname) ||
    parsed.username ||
    parsed.password ||
    parsed.port
  )
    return new Response('Not found', { status: 404 });
  if (parsed.pathname === '/')
    return new Response(
      parsed.hostname === 'settings'
        ? '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Settings</title><link rel="stylesheet" href="/newtab.css"></head><body><main><h1>Settings</h1><p>Your preferences are open in the browser panel.</p></main></body></html>'
        : welcomeToken
          ? welcomeHTML(welcomeToken, name, settings.visualMode)
          : newTabHTML(bookmarks, settings, icon, token, privateWindow, name),
      {
        headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
      },
    );
  const file = parsed.pathname;
  if (
    file !== '/display.woff2' &&
    file !== '/newtab.js' &&
    file !== '/welcome.js' &&
    file !== '/newtab.css' &&
    file !== '/welcome.css'
  )
    return new Response('Not found', { status: 404 });
  try {
    const bytes = await readFile(
      path.join(__dirname, '../internal', file.slice(1)),
    );
    // Only CSS depends on the profile. Pass font and script bytes straight
    // through, without retaining a copy or decoding and re-encoding the script.
    return new Response(
      file === '/newtab.css'
        ? bytes.toString('utf8') + themeCSS(settings, dark, nativeGlass)
        : bytes,
      {
        headers: {
          ...headers,
          'Content-Type':
            file === '/display.woff2'
              ? 'font/woff2'
              : file.endsWith('.css')
                ? 'text/css; charset=utf-8'
                : 'text/javascript; charset=utf-8',
        },
      },
    );
  } catch {
    return new Response('Asset unavailable', { status: 500 });
  }
}
