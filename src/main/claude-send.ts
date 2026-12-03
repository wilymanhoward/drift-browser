import { ClipboardItem, clipboard, nativeImage } from 'electron';
import type { WebContents } from 'electron';

// claude.ai only fills in a prompt that arrives in a link, so a link from
// anywhere can't send messages for the user. Drift presses Enter itself only
// for prompts typed after /claude in its own search boxes; claude.ai links
// from pages, or pasted as addresses, stay fill-in-only.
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

// After a pasted image, waits for claude.ai to show it (a new picture on the
// page) and for its send button to be usable again, which is when the upload
// has finished.
const uploaded = (before: number) => `new Promise((resolve) => {
  const end = Date.now() + 60000;
  let since = 0;
  const check = () => {
    const shown = document.images.length > ${before};
    const send = [...document.querySelectorAll('button[aria-label]')].find(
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

// Sends `prompt` (and `image`, pasted in as an attachment) once the tab
// reaches claude.ai's new chat with the prompt filled in, after a sign-in
// first if needed. Gives up after two minutes; anything unexpected leaves
// the chat filled in for the user to send.
export function sendClaudePrompt(
  page: WebContents,
  prompt: string,
  image?: Uint8Array,
) {
  const until = Date.now() + WAIT;
  const stop = () => {
    page.off('did-finish-load', attempt);
    page.off('did-navigate-in-page', attempt);
  };
  const attempt = async () => {
    if (page.isDestroyed() || Date.now() > until) return stop();
    if (claudePrompt(page.getURL()) !== prompt) return;
    stop();
    const filled = await page
      .executeJavaScriptInIsolatedWorld(WORLD, [{ code: ready(prompt) }])
      .catch(() => false);
    if (filled !== true || page.isDestroyed()) return;
    if (image && !(await attach(page, image))) return;
    // A real key press, as the user would make it.
    page.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    page.sendInputEvent({ type: 'char', keyCode: '\r' });
    page.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  };
  page.on('did-finish-load', attempt);
  page.on('did-navigate-in-page', attempt);
}

// Pastes the image into claude.ai's focused box, as Ctrl+V would, and waits
// for its upload. The image goes through the clipboard, which keeps it.
async function attach(page: WebContents, image: Uint8Array) {
  const picture = nativeImage.createFromBuffer(Buffer.from(image));
  if (picture.isEmpty()) return false;
  const run = (code: string) =>
    page.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]).catch(() => null);
  const before = await run('document.images.length');
  if (typeof before !== 'number' || page.isDestroyed()) return false;
  const png = new Blob([new Uint8Array(picture.toPNG())], {
    type: 'image/png',
  });
  await clipboard.write([new ClipboardItem({ 'image/png': png })]);
  page.focus();
  page.paste();
  return (await run(uploaded(before))) === true && !page.isDestroyed();
}
