import { contextBridge, ipcRenderer } from 'electron';
import { injectBrowserAction } from 'electron-chrome-extensions/browser-action';
import type { BrowserUpdate, DriftAPI } from '../shared/browser';

const api: DriftAPI = {
  pilot: (command) => ipcRenderer.invoke('drift:pilot', command),
  update: (command) => ipcRenderer.invoke('drift:update', command),
  defaultBrowser: (command) =>
    ipcRenderer.invoke('drift:default-browser', command),
  getState: () => ipcRenderer.invoke('drift:state'),
  find: (command) => ipcRenderer.invoke('drift:find', command),
  onFindFocus: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('drift:find-focus', listener);
    return () => ipcRenderer.removeListener('drift:find-focus', listener);
  },
  navigate: (url) => ipcRenderer.invoke('drift:navigate', url),
  lens: (image, text) => ipcRenderer.invoke('drift:lens', image, text),
  getProfileName: () => ipcRenderer.invoke('drift:profile-name'),
  setProfileName: (name) => ipcRenderer.invoke('drift:set-profile-name', name),
  chatImage: (image, text) =>
    ipcRenderer.invoke('drift:chat-image', image, text),
  chatPage: (text) => ipcRenderer.invoke('drift:chat-page', text),
  action: (action) => ipcRenderer.invoke('drift:action', action),
  tab: (command) => ipcRenderer.invoke('drift:tab', command),
  sidebar: (update) => ipcRenderer.invoke('drift:sidebar', update),
  tabCard: (anchor) => ipcRenderer.invoke('drift:tab-card', anchor),
  mediaCard: (anchor) => ipcRenderer.invoke('drift:media-card', anchor),
  closeOverlay: () => ipcRenderer.invoke('drift:close-overlay'),
  getLibrary: () => ipcRenderer.invoke('drift:library'),
  bookmarkId: (url) => ipcRenderer.invoke('drift:bookmark-id', url),
  bookmark: (command) => ipcRenderer.invoke('drift:bookmark', command),
  clearHistory: () => ipcRenderer.invoke('drift:clear-history'),
  getShields: () => ipcRenderer.invoke('drift:shields'),
  privacy: (command) => ipcRenderer.invoke('drift:privacy', command),
  passwords: (command) => ipcRenderer.invoke('drift:passwords', command),
  settings: (value) => ipcRenderer.invoke('drift:settings', value),
  settingsFile: (mode) => ipcRenderer.invoke('drift:settings-file', mode),
  detectBrowsers: () => ipcRenderer.invoke('drift:detect-browsers'),
  importBrowser: (request) =>
    ipcRenderer.invoke('drift:import-browser', request),
  workspace: (command) => ipcRenderer.invoke('drift:workspace', command),
  splitRatio: (ratio) => ipcRenderer.invoke('drift:split-ratio', ratio),
  getDownloads: () => ipcRenderer.invoke('drift:downloads'),
  downloadHistory: () => ipcRenderer.invoke('drift:download-history'),
  download: (command) => ipcRenderer.invoke('drift:download', command),
  extension: (command) => ipcRenderer.invoke('drift:extension', command),
  onOverlay: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      overlay: Parameters<typeof callback>[0],
    ) => callback(overlay);
    ipcRenderer.on('drift:overlay', listener);
    return () => ipcRenderer.removeListener('drift:overlay', listener);
  },
  onState: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: BrowserUpdate,
    ) => callback(state);
    ipcRenderer.on('drift:state', listener);
    return () => ipcRenderer.removeListener('drift:state', listener);
  },
};
contextBridge.exposeInMainWorld('drift', api);
// Exposes window.browserAction, which the toolbar uses for extension buttons.
injectBrowserAction();
