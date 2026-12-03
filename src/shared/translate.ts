// Page translation goes through Google Translate's page proxy, so no
// translation model has to live in Drift's memory. Google fetches the page
// itself, without the user's cookies, and serves it from *.translate.goog.
const SUFFIX = '.translate.goog';

export function isTranslated(url: string) {
  try {
    return new URL(url).hostname.endsWith(SUFFIX);
  } catch {
    return false;
  }
}

// "en-US" -> "en"; Chinese keeps its script (zh-CN or zh-TW), as Google needs.
export function translateLanguage(locale: string) {
  const [lang, region] = locale.toLowerCase().split(/[-_]/);
  if (!/^[a-z]{2,3}$/.test(lang ?? '')) return 'en';
  if (lang === 'zh')
    return region === 'tw' || region === 'hk' ? 'zh-TW' : 'zh-CN';
  return lang;
}

export function translateURL(url: string, lang: string) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) return null;
  if (u.hostname.endsWith(SUFFIX)) return null;
  const params = new URLSearchParams({ sl: 'auto', tl: lang, u: url });
  return `https://translate.google.com/translate?${params}`;
}

// www-example-com.translate.goog/a?_x_tr_tl=th -> https://www.example.com/a
export function originalURL(url: string) {
  const u = new URL(url);
  if (!u.hostname.endsWith(SUFFIX)) return null;
  const label = u.hostname.slice(0, -SUFFIX.length);
  // Google writes "-" as "--" and "." as "-".
  const host = label.replace(/--|-/g, (m) => (m === '--' ? '-' : '.'));
  const params = new URLSearchParams(u.search);
  for (const key of [...params.keys()])
    if (key.startsWith('_x_tr_')) params.delete(key);
  const search = params.toString();
  return `https://${host}${u.pathname}${search ? `?${search}` : ''}${u.hash}`;
}
