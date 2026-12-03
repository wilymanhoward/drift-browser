import { describe, expect, it } from 'vitest';
import {
  isTranslated,
  originalURL,
  translateLanguage,
  translateURL,
} from '../src/shared/translate';

describe('page translation', () => {
  it('picks the target language from the app locale', () => {
    expect(translateLanguage('en-US')).toBe('en');
    expect(translateLanguage('th')).toBe('th');
    expect(translateLanguage('zh-TW')).toBe('zh-TW');
    expect(translateLanguage('zh-CN')).toBe('zh-CN');
    expect(translateLanguage('')).toBe('en');
  });
  it('sends web pages to the Google Translate proxy', () => {
    const url = translateURL('https://example.com/a?b=1#c', 'th')!;
    const u = new URL(url);
    expect(u.origin).toBe('https://translate.google.com');
    expect(u.searchParams.get('tl')).toBe('th');
    expect(u.searchParams.get('sl')).toBe('auto');
    expect(u.searchParams.get('u')).toBe('https://example.com/a?b=1#c');
  });
  it('refuses pages that are not on the web or already translated', () => {
    expect(translateURL('drift://newtab/', 'en')).toBeNull();
    expect(translateURL('file:///C:/a.html', 'en')).toBeNull();
    expect(
      translateURL('https://example-com.translate.goog/?_x_tr_tl=en', 'en'),
    ).toBeNull();
  });
  it('maps a translated page back to the original', () => {
    const translated =
      'https://www-my--site-co-uk.translate.goog/path?q=1&_x_tr_sl=auto&_x_tr_tl=th&_x_tr_hl=th#top';
    expect(isTranslated(translated)).toBe(true);
    expect(originalURL(translated)).toBe(
      'https://www.my-site.co.uk/path?q=1#top',
    );
    expect(isTranslated('https://example.com/')).toBe(false);
    expect(originalURL('https://example.com/')).toBeNull();
  });
});
