import { isExtensionURL } from './extensions';

export const NEW_TAB_URL = 'drift://newtab/';
export const SETTINGS_URL = 'drift://settings/';
export function navigationURL(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value.length > 8192
  ) {
    throw new Error('Enter a web address.');
  }
  const input = value.trim();
  if (input === 'drift://newtab' || input === NEW_TAB_URL) return NEW_TAB_URL;
  if (input === 'drift://settings' || input === SETTINGS_URL)
    return SETTINGS_URL;
  // Extension pages (options, popups opened as tabs) are trusted Drift-side
  // because only installed extensions resolve.
  if (isExtensionURL(input)) return new URL(input).href;
  // Local PDF files open in Chromium's PDF viewer; no other local file does.
  // A Windows path (C:\…) is taken as the file it names.
  const local = /^[a-z]:[\\/]/i.test(input)
    ? // %, # and ? in a file name belong to the name, not to the URL.
      `file:///${input
        .replace(/\\/g, '/')
        .replace(/%/g, '%25')
        .replace(/#/g, '%23')
        .replace(/\?/g, '%3F')}`
    : input;
  if (/^file:/i.test(local)) {
    const url = new URL(local);
    if (!/\.pdf$/i.test(url.pathname))
      throw new Error('Only PDF files can be opened from this computer.');
    return url.href;
  }
  // A bare address gets https://, except this computer's own servers, which
  // almost never have a certificate.
  const candidate =
    /^[a-z][a-z\d+.-]*:/i.test(input) && !/^[\w.-]+:\d+(\/|$)/.test(input)
      ? input
      : `${loopback(input) ? 'http' : 'https'}://${input}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error('Enter a valid web address.');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password
  ) {
    throw new Error(
      'Only HTTP and HTTPS addresses without embedded credentials are supported.',
    );
  }
  if (url.href.length > 8192) throw new Error('This address is too long.');
  return url.href;
}

function loopback(input: string): boolean {
  const host = /^(\[[^\]]*\]|[^/:?#]*)/.exec(input)?.[1].toLowerCase() ?? '';
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}
export function isPageURL(value: string): boolean {
  return (
    value === NEW_TAB_URL ||
    value === SETTINGS_URL ||
    isWebURL(value) ||
    isExtensionURL(value) ||
    isLocalPDF(value)
  );
}

export function isLocalPDF(value: string): boolean {
  try {
    return /^file:/i.test(value) && navigationURL(value) === value;
  } catch {
    return false;
  }
}

export function resolveInput(
  value: unknown,
  template = 'https://www.google.com/search?q={query}',
): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192)
    throw new Error('Enter an address or search term.');
  const input = value.trim();
  if (
    /^[a-z][a-z\d+.-]*:/i.test(input) ||
    /^(localhost|\[[a-f\d:]+\]|[^\s/]+\.[^\s/]+)([:/]|$)/i.test(input)
  )
    return navigationURL(input);
  return navigationURL(template.replace('{query}', encodeURIComponent(input)));
}

// Only an explicit slash command can request sending a chat message.
export function chatCommand(input: string, withAttachment = false) {
  const match = /^\/(claude|gpt)(?:\s+([\s\S]*))?$/i.exec(input.trim());
  if (!match) return null;
  const gpt = match[1].toLowerCase() === 'gpt';
  let characters = [...(match[2] ?? '')].slice(0, 6000);
  while (encodeURIComponent(characters.join('')).length > 6000)
    characters = characters.slice(0, -100);
  const prompt = characters.join('').trim();
  return {
    gpt,
    prompt,
    label: gpt ? 'ChatGPT' : 'Claude',
    host: gpt ? 'chatgpt.com' : 'claude.ai',
    // ChatGPT can submit q immediately. Wait for any image or page text
    // to be added in the composer instead of sending the question alone.
    url:
      (gpt ? 'https://chatgpt.com/' : 'https://claude.ai/new') +
      (prompt && !(gpt && withAttachment)
        ? '?q=' + encodeURIComponent(prompt)
        : ''),
  };
}
export function chatPrefix(input: string) {
  return /^\s*\/(?:claude|gpt)(?=\s|$)/i.exec(input)?.[0].length ?? 0;
}
export function claudeURL(input: string) {
  const command = chatCommand(input);
  return command && !command.gpt ? command.url : null;
}
export function claudePrefix(input: string) {
  return /^\s*\/claude(?=\s|$)/i.exec(input)?.[0].length ?? 0;
}

export function isWebURL(value: string): boolean {
  try {
    navigationURL(value);
    return /^https?:/i.test(value);
  } catch {
    return false;
  }
}

// Schemes Chromium loads itself or that run local files and system tools;
// a link with any of these never goes to another app.
const NOT_APP_SCHEMES = [
  'http',
  'https',
  'about',
  'file',
  'filesystem',
  'javascript',
  'vbscript',
  'data',
  'blob',
  'jar',
  'ws',
  'wss',
  'ftp',
  'view-source',
  'devtools',
  'search',
  'search-ms',
  'shell',
  'drift',
  'chrome',
  'chrome-extension',
  'chrome-untrusted',
];

/** A link meant for another app on this computer, such as mailto:, zoommtg: or msteams:. */
export function isAppURL(value: string): boolean {
  let scheme: string;
  try {
    scheme = new URL(value).protocol.slice(0, -1).toLowerCase();
  } catch {
    return false;
  }
  return !NOT_APP_SCHEMES.includes(scheme) && !scheme.startsWith('ms-');
}
