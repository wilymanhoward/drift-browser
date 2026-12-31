import { ipcRenderer, webFrame } from 'electron';
import type { CosmeticRules } from '../main/cosmetics';
import { youtubeCompatibility } from './youtube';
import { observeCosmetics, recentValues } from './cosmetic-monitor';

// Runs in every page before its scripts. Hiding rules and scriptlets come
// from the main process so the Shields site toggle applies to them too.
if (window === window.top && /^https?:$/.test(location.protocol)) {
  const url = location.href;
  const rules = ipcRenderer.sendSync(
    'drift:cosmetics',
    url,
  ) as CosmeticRules | null;
  if (rules) {
    if (
      location.hostname === 'youtube.com' ||
      location.hostname.endsWith('.youtube.com')
    )
      void webFrame
        .executeJavaScript(`(${youtubeCompatibility.toString()})();`)
        .catch(() => undefined);
    for (const script of rules.scripts)
      webFrame.executeJavaScript(script).catch(() => undefined);
    if (rules.styles) webFrame.insertCSS(rules.styles, { cssOrigin: 'user' });
    window.addEventListener(
      'DOMContentLoaded',
      () => {
        // Rechecking an evicted feature can return CSS already on the page.
        const alreadyApplied = recentValues(64, 32768);
        observeCosmetics(document, (features) => {
          void ipcRenderer
            .invoke('drift:cosmetics-dom', url, features)
            .then((styles: string) => {
              if (styles && !alreadyApplied(styles))
                webFrame.insertCSS(styles, { cssOrigin: 'user' });
            });
        });
      },
      { once: true },
    );
  }
}
