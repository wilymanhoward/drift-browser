import type { WebContents } from 'electron';

// claude.ai only fills in a prompt that arrives in a link, so a link from
// anywhere can't send messages for the user. Drift presses Enter itself only
// for prompts typed after /claude in its own search boxes; claude.ai links
// from pages, or pasted as addresses, stay fill-in-only.
const WAIT = 2 * 60_000;
const WORLD = 1201;

// The prompt of a claude.ai new-chat link, or null.
export function claudePrompt(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.origin === 'https://claude.ai' && parsed.pathname === '/new'
      ? parsed.searchParams.get('q')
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

// Sends `prompt` once the tab reaches claude.ai's new chat with it filled in,
// after a sign-in first if needed. Gives up after two minutes.
export function sendClaudePrompt(page: WebContents, prompt: string) {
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
    // A real key press, as the user would make it.
    page.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    page.sendInputEvent({ type: 'char', keyCode: '\r' });
    page.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  };
  page.on('did-finish-load', attempt);
  page.on('did-navigate-in-page', attempt);
}
