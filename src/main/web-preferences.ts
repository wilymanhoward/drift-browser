import type { WebPreferences } from 'electron';

// Consumers spread these into a new object for each WebContents. Do not
// accept untrusted page preferences or reuse a mutable options object.
const common = {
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
} satisfies WebPreferences;

export const isolatedPreferences = Object.freeze({
  ...common,
  nodeIntegrationInSubFrames: false,
  plugins: false,
  disableDialogs: true,
} satisfies WebPreferences);

export const browsingPreferences = Object.freeze({
  ...common,
  // Electron requires subframe preloads for Drift's third-party cookie
  // partitioning. Keep them sandboxed and isolated from website scripts.
  nodeIntegrationInSubFrames: true,
  plugins: true, // Chromium's built-in PDF viewer.
  safeDialogs: true,
} satisfies WebPreferences);
