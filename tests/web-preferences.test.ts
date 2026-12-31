import { describe, expect, it } from 'vitest';
import {
  browsingPreferences,
  isolatedPreferences,
} from '../src/main/web-preferences';

describe('renderer security policy', () => {
  it.each([
    ['browser interface', isolatedPreferences],
    ['web content', browsingPreferences],
  ] as const)('enforces isolation in %s', (_, preferences) => {
    expect(preferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      experimentalFeatures: false,
      enableWebSQL: false,
      navigateOnDragDrop: false,
    });
    expect(Object.isFrozen(preferences)).toBe(true);
  });

  it('keeps browsing capabilities out of the interface and its prompts', () => {
    expect(isolatedPreferences).toMatchObject({
      plugins: false,
      nodeIntegrationInSubFrames: false,
      disableDialogs: true,
    });
    expect(browsingPreferences).toMatchObject({
      plugins: true,
      nodeIntegrationInSubFrames: true,
      safeDialogs: true,
    });
    expect(browsingPreferences).not.toHaveProperty('disableDialogs', true);
  });
});
