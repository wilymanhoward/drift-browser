export const SIDEBAR_WIDTH = 208;
export const COLLAPSED_WIDTH = 44;
export const CONTENT_INSET = 8;
// Height of the top toolbar in the top layout; keep in sync with --topbar in
// renderer/style.css.
export const TOP_BAR = 40;
export const SPLIT_TOOLBAR_HEIGHT = 32;
// Strip kept free of page content when the toolbar auto-hides, so hovering it reveals the bar.
export const HOT_ZONE = 4;
// Duration in ms of the toolbar's slide; keep in sync with --topbar-slide in
// renderer/style.css.
export const TOPBAR_SLIDE = 220;
export const ACTIONS = [
  'find',
  'zoom-in',
  'zoom-out',
  'zoom-reset',
  'print',
  'fullscreen',
  'pip',
  'translate',
  'back',
  'forward',
  'reload',
  'minimize',
  'maximize',
  'close',
  'new-tab',
  'new-window',
  'show-menu',
  'reopen-tab',
  'open-command',
  'show-history',
  'show-bookmarks',
  'show-shields',
  'private-window',
  'show-settings',
  'show-workspaces',
  'show-downloads',
  'show-extensions',
  'compact',
  'split',
] as const;
export type BrowserAction = (typeof ACTIONS)[number];
export interface TabState {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
  favicon: string | null;
  audible: boolean;
  muted: boolean;
  // Sound the tab has played, for the sidebar's now-playing card; silent
  // video (previews, muted ads) never counts.
  media?: 'playing' | 'paused';
  workspaceId: string;
  pinned: boolean;
  unloaded: boolean;
  // The tab group it belongs to, if any.
  groupId?: string;
}
// Tab group colors, as in Chrome's palette.
// Grey comes last, so a new group always starts with a real color.
export const GROUP_COLORS = {
  blue: '#0a84ff',
  red: '#ff453a',
  yellow: '#ffd60a',
  green: '#30d158',
  pink: '#ff375f',
  purple: '#bf5af2',
  cyan: '#64d2ff',
  orange: '#ff9f0a',
  grey: '#8e8e93',
} as const;
export type GroupColor = keyof typeof GROUP_COLORS;
export interface TabGroup {
  id: string;
  name: string;
  color: GroupColor;
  collapsed: boolean;
}
// Where a hovered sidebar tab sits, in window coordinates; edge is the
// sidebar's side facing the page.
export interface TabCardAnchor {
  id: string;
  top: number;
  edge: number;
}
export interface SidebarPreferences {
  pinned: boolean;
  width: number;
}
export interface BrowserState extends Omit<TabState, 'id'> {
  tabs: TabState[];
  groups: TabGroup[];
  activeTabId: string;
  maximized: boolean;
  canReopen: boolean;
  sidebar: SidebarPreferences & { expanded: boolean };
  storageError: string | null;
  overlay:
    | 'menu'
    | 'command'
    | 'history'
    | 'bookmarks'
    | 'shields'
    | 'settings'
    | 'workspaces'
    | 'downloads'
    | 'extensions'
    | null;
  workspaces: import('./power').Workspace[];
  activeWorkspaceId: string;
  compact: boolean;
  compactPreview:
    | {
        snapshot: string;
        bounds: { x: number; y: number; width: number; height: number };
      }[]
    | null;
  split: { ids: [string, string]; ratio: number; preview?: boolean } | null;
  privateWindow: boolean;
  settings: import('./settings').Settings;
  sidebarPosition: 'left' | 'right';
  dark: boolean;
  find: import('./page-tools').FindState | null;
  zoomPercent: number;
  htmlFullscreen: boolean;
  topbarVisible: boolean;
  topInset: number;
  // Null in private windows, where Chromium cannot run extensions.
  extensions: import('./extensions').ExtensionsState | null;
}
export type TabCommand =
  | {
      type:
        | 'select'
        | 'close'
        | 'duplicate'
        | 'mute'
        | 'play-pause'
        | 'close-others'
        | 'menu'
        | 'pin'
        | 'sleep'
        | 'split'
        | 'detach';
      id: string;
    }
  | { type: 'move'; id: string; index: number }
  // Group commands take the group's id.
  | { type: 'group-menu' | 'group-toggle'; id: string }
  | { type: 'group-rename'; id: string; name: string }
  // Puts a tab in a group, or takes it out of any with an empty group id.
  | { type: 'group'; id: string; group: string };
export type SidebarUpdate = Partial<SidebarPreferences> & {
  expanded?: boolean;
  topbar?: boolean;
};
export interface UpdateStatus {
  state:
    | 'unsupported'
    | 'idle'
    | 'checking'
    | 'latest'
    | 'downloading'
    | 'ready'
    | 'error';
  current: string;
  // The release being downloaded or ready to install.
  version?: string;
  percent?: number;
}
export interface DriftAPI {
  update(command: 'status' | 'check' | 'install'): Promise<UpdateStatus>;
  defaultBrowser(
    command: 'status' | 'open-settings',
  ): Promise<import('./default-browser').DefaultBrowserStatus>;
  getState(): Promise<BrowserState>;
  navigate(url: string): Promise<void>;
  lens(image: Uint8Array, text: string): Promise<void>;
  // A pasted image with "/claude <prompt>": opens claude.ai and sends both.
  claude(image: Uint8Array, text: string): Promise<void>;
  // "/claude <question>" about the open page, sent along with its text.
  claudePage(text: string): Promise<void>;
  action(action: BrowserAction): Promise<void>;
  tab(command: TabCommand): Promise<void>;
  sidebar(update: SidebarUpdate): Promise<void>;
  tabCard(anchor: TabCardAnchor | null): Promise<void>;
  // The now-playing controls beside the disc for that tab; null on leave.
  mediaCard(anchor: TabCardAnchor | null): Promise<void>;
  onState(callback: (state: BrowserState) => void): () => void;
  closeOverlay(): Promise<void>;
  getLibrary(): Promise<LibraryData>;
  // The bookmark saved for this address, without fetching all of history.
  bookmarkId(url: string): Promise<string | null>;
  bookmark(command: BookmarkCommand): Promise<void>;
  clearHistory(): Promise<void>;
  onOverlay(callback: (overlay: OverlayEvent) => void): () => void;
  getShields(): Promise<import('./privacy').ShieldsState>;
  privacy(command: import('./privacy').PrivacyCommand): Promise<void>;
  passwords(
    command: import('./passwords').PasswordCommand,
  ): Promise<import('./passwords').PasswordList>;
  settings(value: import('./settings').Settings): Promise<void>;
  settingsFile(mode: 'import' | 'export' | 'wallpaper'): Promise<void>;
  detectBrowsers(): Promise<import('./browser-import').BrowserImportSource[]>;
  importBrowser(
    request: import('./browser-import').BrowserImportRequest,
  ): Promise<import('./browser-import').BrowserImportResult>;
  workspace(command: import('./power').WorkspaceCommand): Promise<void>;
  splitRatio(ratio: number): Promise<void>;
  getDownloads(): Promise<import('./power').DownloadState[]>;
  download(command: import('./power').DownloadCommand): Promise<void>;
  find(command: import('./page-tools').FindCommand): Promise<void>;
  onFindFocus(callback: () => void): () => void;
  extension(command: import('./extensions').ExtensionCommand): Promise<void>;
}

export interface HistoryEntry {
  url: string;
  title: string;
  lastVisited: number;
  visits: number;
}
export interface Bookmark {
  id: string;
  url: string;
  title: string;
  folder: string;
  createdAt: number;
}
export interface LibraryData {
  history: HistoryEntry[];
  bookmarks: Bookmark[];
  error: string | null;
}
export type BookmarkCommand =
  | { type: 'save'; id?: string; url: string; title: string; folder: string }
  | { type: 'remove'; id: string };
export interface OverlayEvent {
  kind: NonNullable<BrowserState['overlay']>;
  newTab: boolean;
  query: string;
  snapshot: string | null;
  bounds: { x: number; y: number; width: number; height: number };
}
