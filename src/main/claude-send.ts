import { ClipboardItem, clipboard, nativeImage } from 'electron';
import type { WebContents } from 'electron';
import type { chatCommand } from '../shared/navigation';

// Only explicit slash commands arm submission. Ordinary links never do.
const WAIT = 2 * 60_000;
const WORLD = 1201;

// The prompt of a claude.ai new-chat link ('' when it has none), or null
// for any other address.
export function claudePrompt(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.origin === 'https://claude.ai' && parsed.pathname === '/new'
      ? (parsed.searchParams.get('q') ?? '')
      : null;
  } catch {
    return null;
  }
}

// Waits (in an isolated world, out of the page's reach) for claude.ai's box
// to hold exactly this prompt, then puts the caret in it.
const ready = (prompt: string) => `new Promise((resolve) => {
  const prompt = ${JSON.stringify(prompt.trim())};
  const end = Date.now() + 15000;
  const check = () => {
    const box = [...document.querySelectorAll('[contenteditable="true"]')]
      .find((el) => el.innerText.trim() === prompt);
    if (box) {
      box.focus();
      const range = document.createRange();
      range.selectNodeContents(box);
      range.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return resolve(true);
    }
    if (Date.now() > end) return resolve(false);
    setTimeout(check, 250);
  };
  check();
})`;

// After a paste, waits for the send button to be usable again, which
// is when the upload has finished, and for a pasted image to show (a new
// picture on the page).
const uploaded = (before: number) => `new Promise((resolve) => {
  const end = Date.now() + 60000;
  let since = 0;
  const check = () => {
    const shown = document.images.length > ${before};
    const send = document.querySelector('button[data-testid=send-button]') ?? [...document.querySelectorAll('button[aria-label]')].find(
      (b) => /send/i.test(b.getAttribute('aria-label')),
    );
    const usable =
      send && !send.disabled && send.getAttribute('aria-disabled') !== 'true';
    if (shown && usable) {
      since ||= Date.now();
      if (Date.now() - since > 1000) return resolve(true);
    } else since = 0;
    if (Date.now() > end) return resolve(false);
    setTimeout(check, 250);
  };
  check();
})`;

// The page's title, address and visible text, read out of the page's reach.
const MAX_PAGE_TEXT = 100_000;
export async function readPage(page: WebContents) {
  // A page stuck in an alert or a hung renderer never answers.
  const read: unknown = await Promise.race([
    page
      .executeJavaScriptInIsolatedWorld(WORLD, [
        {
          code: `({ title: document.title, text: document.body ? document.body.innerText : '' })`,
        },
      ])
      .catch(() => null),
    new Promise((resolve) => setTimeout(resolve, 5000, null)),
  ]);
  if (
    !read ||
    typeof read !== 'object' ||
    typeof (read as { text: unknown }).text !== 'string'
  )
    return null;
  const { title, text } = read as { title: unknown; text: string };
  // Starts on a new paragraph, so short pages pasted inline don't run into
  // the question.
  return [
    '',
    '',
    typeof title === 'string' ? title : '',
    page.getURL(),
    '',
    text.slice(0, MAX_PAGE_TEXT),
  ].join('\n');
}

// For attachments, use the visible editor even if a hidden fallback
// textarea is still mounted while ChatGPT initializes.
const gptBox = `[...document.querySelectorAll('#prompt-textarea, .ProseMirror[contenteditable="true"]')]
  .find(box => box.getClientRects().length && (box.isContentEditable ||
    (box instanceof HTMLTextAreaElement && !box.disabled && !box.readOnly)))`;
const claudeBox = `[...document.querySelectorAll('.ProseMirror[contenteditable="true"], [data-testid="chat-input"][contenteditable="true"], [contenteditable="true"][role="textbox"], textarea[data-testid="chat-input"]')]
  .find(box => box.getClientRects().length && getComputedStyle(box).visibility==='visible' && !box.disabled && !box.readOnly)`;
const composerReady = (
  prompt: string,
  gpt: boolean,
) => `new Promise(resolve => {
  const end=Date.now()+15000;
  let previous;
  const check=()=>{
    const url=new URL(location.href);
    if(url.origin+url.pathname!==${JSON.stringify(gpt ? 'https://chatgpt.com/' : 'https://claude.ai/new')} || url.searchParams.has('q'))return resolve(false);
    const box=${gpt ? gptBox : claudeBox};
    if(box && box===previous){
      if ((box.value ?? box.innerText).trim()) return resolve(false);
      box.focus();
      if(document.activeElement !== box)return resolve(false);
      const prompt=${JSON.stringify(prompt)};
      if(prompt)document.execCommand('insertText',false,prompt);
      return resolve((box.value ?? box.innerText).trim().replace(/\\s+/g,' ') === prompt.trim().replace(/\\s+/g,' '));
    }
    previous=box;
    if(Date.now()>=end)return resolve(false);
    setTimeout(check,200)
  };
  check();
})`;
// Providers can remove q or add model preferences while the editor loads.
// Keep the origin, new-chat path and any remaining question pinned.
function commandPage(address: string, gpt: boolean, prompt?: string) {
  const url = URL.parse(address);
  return (
    !!url &&
    url.origin === (gpt ? 'https://chatgpt.com' : 'https://claude.ai') &&
    url.pathname === (gpt ? '/' : '/new') &&
    (!url.searchParams.has('q') || url.searchParams.get('q') === prompt)
  );
}
function pressEnter(page: WebContents) {
  page.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
  page.sendInputEvent({ type: 'char', keyCode: '\r' });
  page.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
}

// Wait for the site's own prefill to settle. Never retry a click or retype
// a cleared question: the site may already have sent it.
const submitPrompt = (
  expected: string,
  gpt: boolean,
  linked: boolean,
) => `new Promise(resolve=>{
  const prompt=${JSON.stringify(expected)};
  const end=Date.now()+30000;
  let since=0, previous;
  const activity=new AbortController();
  const cancel=event=>{if(event.isTrusted && (event.type!=='beforeinput' || since))activity.abort()};
  for(const type of ['beforeinput','keydown','pointerdown']){
    document.addEventListener(type,cancel,{capture:true,signal:activity.signal});
  }
  const finish=resolve;
  resolve=value=>{activity.abort();finish(value)};
  const check=()=>{
    const url=new URL(location.href);
    if(url.origin+url.pathname!==${JSON.stringify(gpt ? 'https://chatgpt.com/' : 'https://claude.ai/new')} ||
       (url.searchParams.has('q') && url.searchParams.get('q')!==prompt) ||
       activity.signal.aborted || Date.now()>=end || document.querySelector('[data-message-author-role="user"],[data-testid="stop-button"],[data-testid="user-message"]'))return resolve(false);
    const box=${
      gpt
        ? gptBox
        : !linked
          ? claudeBox
          : `[...document.querySelectorAll('[contenteditable="true"],textarea')]
      .find(el=>el.getClientRects().length && !el.disabled && !el.readOnly && (el.value??el.innerText).trim())`
    };
    const value=box ? (box.value ?? box.innerText).trim() : '';
    if(${linked} && !value && !since)return setTimeout(check,150);
    if(!box || value.replace(/\\s+/g,' ')!==prompt.trim().replace(/\\s+/g,' '))return resolve(false);
    if(previous!==box){previous=box; since=Date.now();}
    const scope=box.closest('form') || document;
    const button=[...scope.querySelectorAll('button[data-testid="send-button"],button[data-testid="send-message-button"],button[aria-label="Send prompt" i],button[aria-label="Send message" i],button[aria-label="Send" i],button[id="composer-submit-button"]')]
      .find(b=>b.getClientRects().length && getComputedStyle(b).visibility==='visible' && !/stop|voice|dictat/i.test(b.getAttribute('aria-label')||''));
    if(Date.now()-since>=${linked ? 1000 : 0}){
      if(button && !button.disabled && button.getAttribute('aria-disabled')!=='true'){
        button.click();
        return resolve(true);
      }
      if(!button && ${linked || !gpt} && Date.now()-since>=1800 && document.hasFocus()){
        box.focus();
        if(document.activeElement===box)return resolve('enter');
      }
    }
    setTimeout(check,120);
  };
  check();
})`;

// Retain at most one pending command per tab. A normal visit to a provider
// after navigating elsewhere must never pick up a previously typed request.
const pending = new WeakMap<WebContents, () => void>();
export function sendChatPrompt(
  page: WebContents,
  command: NonNullable<ReturnType<typeof chatCommand>>,
  image?: Uint8Array,
  text?: string,
) {
  pending.get(page)?.();
  const { prompt, gpt } = command;
  const linked = !image && !text;
  const expected = prompt + (text ?? '');
  const matches = () => {
    if (page.isDestroyed()) return false;
    const url = page.getURL();
    if (linked || text)
      return commandPage(url, gpt, linked ? prompt : undefined);
    return gpt ? url === command.url : claudePrompt(url) === prompt;
  };
  const until = Date.now() + WAIT;
  const timer = setTimeout(() => stop(), WAIT);
  timer.unref();
  const stop = () => {
    clearTimeout(timer);
    pending.delete(page);
    page.off('did-start-navigation', checkDestination);
    page.off('destroyed', stop);
    page.off('dom-ready', attempt);
    page.off('did-finish-load', attempt);
    page.off('did-navigate-in-page', attempt);
  };
  const checkDestination = (
    _event: Electron.Event,
    url: string,
    _inPlace: boolean,
    main: boolean,
  ) => {
    if (!main) return;
    const origin = URL.parse(url)?.origin;
    if (
      gpt
        ? origin !== 'https://chatgpt.com' &&
          origin !== 'https://auth.openai.com'
        : origin !== 'https://claude.ai'
    )
      stop();
  };
  const attempt = async () => {
    if (page.isDestroyed() || Date.now() > until) return stop();
    if (!matches()) return;
    stop();
    if (!linked) {
      const filled = await page
        .executeJavaScriptInIsolatedWorld(WORLD, [
          { code: gpt || text ? composerReady(expected, gpt) : ready(prompt) },
        ])
        .catch(() => false);
      if (filled !== true || !matches()) return;
      if (image) {
        if (!(await attach(page, image, matches)) || !matches()) return;
        if (!gpt) return pressEnter(page);
      }
    }
    const result = await page
      .executeJavaScriptInIsolatedWorld(WORLD, [
        { code: submitPrompt(expected, gpt, linked) },
      ])
      .catch(() => false);
    if (result === 'enter' && matches() && page.isFocused()) pressEnter(page);
  };
  pending.set(page, stop);
  page.on('did-start-navigation', checkDestination);
  page.once('destroyed', stop);
  if (linked) page.on('dom-ready', attempt);
  page.on('did-finish-load', attempt);
  page.on('did-navigate-in-page', attempt);
}

// Pastes the image into the focused composer, as Ctrl+V would, and waits
// for its upload.
async function attach(
  page: WebContents,
  image: Uint8Array,
  matches: () => boolean,
) {
  const picture = nativeImage.createFromBuffer(Buffer.from(image));
  if (picture.isEmpty()) return false;
  const png = new Blob([new Uint8Array(picture.toPNG())], {
    type: 'image/png',
  });
  return paste(page, new ClipboardItem({ 'image/png': png }), matches);
}

// Pastes through the clipboard, for an attachment,
// then puts back what the user had there.
async function paste(
  page: WebContents,
  item: ClipboardItem,
  matches: () => boolean,
) {
  const run = (code: string) =>
    page.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]).catch(() => null);
  const before = await run('document.images.length');
  if (typeof before !== 'number' || page.isDestroyed()) return false;
  // Electron only writes back items built anew, so copy each format out.
  const saved = await clipboard
    .read()
    .then((items) =>
      Promise.all(
        items.map(
          async (old) =>
            new ClipboardItem(
              Object.fromEntries(
                await Promise.all(
                  old.types.map(async (type) => [
                    type,
                    await old.getType(type),
                  ]),
                ),
              ),
            ),
        ),
      ),
    )
    .catch(() => []);
  if (!matches()) return false;
  await clipboard.write([item]);
  let done = false;
  if (matches()) {
    page.focus();
    page.paste();
    done = (await run(uploaded(before))) === true;
  }
  // Copied files and other formats Electron can't read can't be put back;
  // then the pasted item stays rather than wiping the clipboard.
  if (saved.length) await clipboard.write(saved).catch(() => {});
  return done && !page.isDestroyed();
}
