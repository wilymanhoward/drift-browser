import { expect, it } from 'vitest';
import { SIDEBAR_SLIDE } from '../src/shared/browser';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import { newTabHTML, newTabResponse } from '../src/main/new-tab';

it('opts in to sidebar, welcome and new tab motion only for Balance and Appearance', async () => {
  expect(SIDEBAR_SLIDE.performance).toBe(0);
  expect(SIDEBAR_SLIDE.balance).toBeGreaterThan(0);
  expect(SIDEBAR_SLIDE.appearance).toBeGreaterThan(SIDEBAR_SLIDE.balance);
  for (const visualMode of ['performance', 'balance', 'appearance'] as const) {
    const settings = { ...DEFAULT_SETTINGS, visualMode };
    const home = newTabHTML([], settings);
    const welcome = await (
      await newTabResponse(
        'drift://newtab/',
        [],
        settings,
        false,
        false,
        undefined,
        '',
        false,
        '',
        'token',
      )
    ).text();
    for (const html of [home, welcome]) {
      if (visualMode === 'performance')
        expect(html).not.toContain('data-motion');
      else expect(html).toContain('data-motion="' + visualMode + '"');
    }
  }
});
