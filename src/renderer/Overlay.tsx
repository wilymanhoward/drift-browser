import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, CSSProperties } from 'react';
import {
  X,
  Search,
  Bookmark as BookmarkIcon,
  Clock,
  ArrowUpRight,
  PanelsTopLeft,
  Plus,
  Printer,
  Settings as Gear,
  PictureInPicture2,
  Languages,
  Minus,
  Maximize,
  RotateCw,
  PanelLeft,
  Layers,
  Undo2,
} from 'lucide-react';
import type {
  BrowserAction,
  BrowserState,
  LibraryData,
  OverlayEvent,
} from '../shared/browser';
import {
  chatPrefix,
  chatCommand,
  isWebURL,
  NEW_TAB_URL,
  SETTINGS_URL,
  resolveInput,
} from '../shared/navigation';
import { initialSuggestions, searchEntries } from '../shared/search';
import type { SearchEntry } from '../shared/search';
import {
  Downloads,
  LibraryPanel,
  PanelBoundary,
  Settings,
  Workspaces,
} from './Panels';
import type { DownloadList } from './useDownloads';
import { ExtensionsPanel } from './Extensions';
import { searchTemplate } from '../shared/settings';
import BrowserMenu from './BrowserMenu';

const matchIcons = {
  tab: PanelsTopLeft,
  history: Clock,
  bookmark: BookmarkIcon,
};
const commandIcons: Record<string, typeof Search> = {
  new: Plus,
  history: Clock,
  bookmarks: BookmarkIcon,
  settings: Gear,
  find: Search,
  print: Printer,
  pip: PictureInPicture2,
  translate: Languages,
  'zoom-in': Plus,
  'zoom-out': Minus,
  'zoom-reset': Maximize,
  fullscreen: Maximize,
  workspaces: Layers,
  pin: PanelLeft,
  reload: RotateCw,
  reopen: Undo2,
};
const matchLabels = {
  tab: 'Switch to tab',
  history: 'History',
  bookmark: 'Bookmark',
};

function Modal({
  command,
  label,
  close,
  children,
  pageBounds,
}: {
  command: boolean;
  label: string;
  close: () => void;
  children: ReactNode;
  pageBounds?: CSSProperties;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (pageBounds) dialog.current?.show();
    else dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`chrome-dialog ${pageBounds ? 'settings-dialog' : command ? 'command-dialog' : ''}`}
      style={pageBounds}
      aria-label={label}
      onKeyDown={(event) => {
        if (pageBounds && event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="dialog-content">
        <div className="dialog-heading">
          <h1 className={command ? 'sr-only' : undefined}>{label}</h1>
          <button aria-label="Close dialog" onClick={close}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export default function Overlay({
  event,
  state,
  downloads,
}: {
  event: OverlayEvent;
  state: BrowserState;
  downloads: DownloadList;
}) {
  const [library, setLibrary] = useState<LibraryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!['command', 'bookmarks', 'history'].includes(event.kind)) return;
    let live = true;
    void window.drift
      .getLibrary()
      .then((data) => {
        if (live) setLibrary(data);
      })
      .catch(() => {
        if (live) setError('The library could not be loaded.');
      });
    return () => {
      live = false;
    };
  }, [event]);
  const close = () => {
    void window.drift
      .closeOverlay()
      .catch(() => setError('The dialog could not be closed.'));
  };
  const inset =
    state.compact || state.htmlFullscreen
      ? 0
      : state.settings.contentInset
        ? 8
        : 0;
  const side = state.htmlFullscreen
    ? 0
    : state.compact
      ? 6
      : state.sidebar.expanded
        ? state.sidebar.width
        : state.settings.collapsedWidth;
  const preview = event.snapshot && (
    <div className="page-preview">
      <img
        className="page-snapshot"
        src={event.snapshot}
        alt=""
        style={{
          left: event.bounds.x,
          top: event.bounds.y,
          width: event.bounds.width,
          height: event.bounds.height,
        }}
      />
    </div>
  );
  if (event.kind === 'menu')
    return (
      <>
        {state.url !== SETTINGS_URL && preview}
        <BrowserMenu state={state} close={close} />
      </>
    );
  return (
    <>
      {preview}
      <Modal
        command={event.kind === 'command'}
        pageBounds={
          event.kind === 'settings'
            ? {
                left: (state.sidebarPosition === 'left' ? side : 0) + inset,
                right: (state.sidebarPosition === 'right' ? side : 0) + inset,
                top: state.topInset + inset,
                bottom: inset,
              }
            : undefined
        }
        label={
          event.kind === 'command'
            ? event.newTab
              ? 'New tab'
              : 'Search and navigate'
            : event.kind === 'history'
              ? 'History'
              : event.kind === 'settings'
                ? 'Settings'
                : event.kind === 'workspaces'
                  ? 'Workspaces'
                  : event.kind === 'downloads'
                    ? 'Downloads'
                    : event.kind === 'extensions'
                      ? 'Extensions'
                      : 'Bookmarks'
        }
        close={close}
      >
        {(error || library?.error || state.storageError) && (
          <p role="alert" className="error">
            {error || library?.error || state.storageError}
          </p>
        )}
        {event.kind === 'workspaces' || event.kind === 'settings' ? (
          <PanelBoundary>
            {event.kind === 'workspaces' ? (
              <Workspaces state={state} />
            ) : (
              <Settings state={state} downloads={downloads} />
            )}
          </PanelBoundary>
        ) : event.kind === 'downloads' ? (
          <PanelBoundary>
            <Downloads {...downloads} />
          </PanelBoundary>
        ) : event.kind === 'extensions' ? (
          <ExtensionsPanel state={state} />
        ) : !library ? (
          <p role="status">Loading saved pages…</p>
        ) : event.kind === 'command' ? (
          <CommandBar event={event} state={state} library={library} />
        ) : (
          <PanelBoundary>
            <LibraryPanel
              kind={event.kind}
              state={state}
              library={library}
              refresh={async () => setLibrary(await window.drift.getLibrary())}
            />
          </PanelBoundary>
        )}
      </Modal>
    </>
  );
}
function CommandBar({
  event,
  state,
  library,
}: {
  event: OverlayEvent;
  state: BrowserState;
  library: LibraryData;
}) {
  const [query, setQuery] = useState(event.query);
  const [selected, setSelected] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  // Held in memory only; sent to Google Lens on Enter, never on paste.
  const [image, setImage] = useState<{
    bytes: Uint8Array;
    preview: string;
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const mirror = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The combobox keeps focus, so the browser won't scroll its active option.
    if (selected < 0) list.current?.scrollTo(0, 0);
    else
      list.current
        ?.querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: 'nearest' });
  }, [selected, query]);
  useLayoutEffect(() => {
    setQuery(event.query);
    setSelected(-1);
    setImage(null);
    // A paste immediately after Ctrl+L must replace the old address.
    input.current?.focus();
    input.current?.select();
  }, [event]);
  const commands = useMemo(() => {
    const items: {
      id: string;
      title: string;
      action: BrowserAction | 'pin';
    }[] = [
      { id: 'new', title: 'Open a new tab', action: 'new-tab' },
      { id: 'history', title: 'Show browsing history', action: 'show-history' },
      { id: 'bookmarks', title: 'Show bookmarks', action: 'show-bookmarks' },
      { id: 'settings', title: 'Open settings', action: 'show-settings' },
      { id: 'find', title: 'Find in current page', action: 'find' },
      { id: 'print', title: 'Print current page', action: 'print' },
      { id: 'pip', title: 'Picture in picture', action: 'pip' },
      { id: 'translate', title: 'Translate page', action: 'translate' },
      { id: 'zoom-in', title: 'Zoom in', action: 'zoom-in' },
      { id: 'zoom-out', title: 'Zoom out', action: 'zoom-out' },
      { id: 'zoom-reset', title: 'Reset page zoom', action: 'zoom-reset' },
      { id: 'fullscreen', title: 'Toggle fullscreen', action: 'fullscreen' },
      {
        id: 'workspaces',
        title: 'Manage workspaces',
        action: 'show-workspaces',
      },
      { id: 'downloads', title: 'Show downloads', action: 'show-downloads' },
      {
        id: 'extensions',
        title: 'Manage extensions',
        action: 'show-extensions',
      },
      { id: 'compact', title: 'Toggle compact mode', action: 'compact' },
      { id: 'split', title: 'Toggle split view', action: 'split' },
      {
        id: 'pin',
        title: state.sidebar.pinned ? 'Unpin sidebar' : 'Pin sidebar open',
        action: 'pin',
      },
      { id: 'reload', title: 'Reload current tab', action: 'reload' },
      ...(state.canReopen
        ? [
            {
              id: 'reopen',
              title: 'Reopen closed tab',
              action: 'reopen-tab' as const,
            },
          ]
        : []),
    ];
    return items;
  }, [state.sidebar.pinned, state.canReopen]);
  // Chat and image searches never show saved matches. Skip building and
  // retaining thousands of duplicate rows while the provider handles input.
  const chat = chatCommand(query);
  const hideResults = !!(image || chat);
  const entries = useMemo<SearchEntry[]>(
    () =>
      hideResults
        ? []
        : [
            ...state.tabs.map((tab) => ({
              id: tab.id,
              kind: 'tab' as const,
              title: tab.title || 'New tab',
              url: tab.url,
            })),
            ...library.bookmarks.map((item) => ({
              id: item.id,
              url: item.url,
              title: item.title,
              kind: 'bookmark' as const,
            })),
            ...library.history.map((item) => ({
              url: item.url,
              title: item.title,
              id: item.url,
              kind: 'history' as const,
            })),
            ...commands.map((command) => ({
              id: command.id,
              title: command.title,
              kind: 'command' as const,
              url: '',
            })),
          ],
    [state.tabs, library, commands, hideResults],
  );
  const provider = chat?.label;
  const prefix = chatPrefix(query);
  // The colored copy behind the input follows it when long text scrolls.
  const syncMirror = () => {
    if (mirror.current && input.current)
      mirror.current.scrollLeft = input.current.scrollLeft;
  };
  useEffect(syncMirror);
  const results = useMemo(
    () =>
      hideResults
        ? []
        : query.trim()
          ? searchEntries(entries, query)
          : initialSuggestions(entries),
    [hideResults, entries, query],
  );
  // On a web page, a chat command can also take the page along.
  const pageAsk = !!chat && !image && isWebURL(state.url);
  const pageSite = pageAsk ? new URL(state.url).host : '';
  const run = async (entry?: SearchEntry, aboutPage = false) => {
    setError(null);
    try {
      if (aboutPage) {
        await window.drift.chatPage(query);
      } else if (image && chat && !entry) {
        await window.drift.chatImage(image.bytes, query);
        setImage(null);
      } else if (image && !entry) {
        await window.drift.lens(image.bytes, query);
        setImage(null);
      } else if (entry?.kind === 'command') {
        const command = commands.find((item) => item.id === entry.id)!;
        await window.drift.closeOverlay();
        if (command.action === 'pin')
          await window.drift.sidebar({ pinned: !state.sidebar.pinned });
        else await window.drift.action(command.action);
      } else if (entry?.kind === 'tab') {
        await window.drift.tab({ type: 'select', id: entry.id });
        await window.drift.closeOverlay();
      } else {
        const target = entry?.url ?? query;
        resolveInput(
          entry?.url ?? chat?.url ?? query,
          searchTemplate(state.settings),
        );
        await window.drift.navigate(target);
      }
    } catch {
      setError(
        aboutPage
          ? `This page could not be read for ${provider}.`
          : image && chat
            ? 'Could not attach the image to ' + provider + '.'
            : image
              ? 'Google Lens could not take this image. Try a PNG or JPEG under 20 MB.'
              : 'Enter a valid address or search term.',
      );
    }
  };
  return (
    <>
      <form
        className="command-input"
        onSubmit={(event) => {
          event.preventDefault();
          if (pageAsk && selected === 0) void run(undefined, true);
          else void run(selected >= 0 ? results[selected] : undefined);
        }}
      >
        <Search size={20} />
        {image && (
          <div className="command-attachments">
            <span className="command-image">
              <img src={image.preview} alt="Pasted image" />
              <button
                type="button"
                aria-label="Remove image"
                onClick={() => {
                  setImage(null);
                  input.current?.focus();
                }}
              >
                <X size={14} />
              </button>
            </span>
          </div>
        )}
        <span
          className={`query-field${prefix ? (chat?.gpt ? ' chat gpt' : ' chat') : ''}`}
        >
          {prefix > 0 && (
            <span className="query-mirror" aria-hidden="true" ref={mirror}>
              <mark>{query.slice(0, prefix)}</mark>
              {query.slice(prefix)}
            </span>
          )}
          <input
            ref={input}
            onScroll={syncMirror}
            onSelect={syncMirror}
            role="combobox"
            aria-label="Web address"
            aria-expanded={results.length > 0 || !!chat}
            aria-controls="command-results"
            aria-describedby="command-hint"
            aria-autocomplete="list"
            aria-activedescendant={
              selected >= 0 ? `result-${selected}` : undefined
            }
            value={query}
            placeholder={
              image
                ? 'Add words to your image search'
                : 'Search or enter an address'
            }
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(-1);
              setError(null);
            }}
            onPaste={(event) => {
              // Text pastes as before; only a clipboard holding just an image
              // becomes the chip.
              const data = event.clipboardData;
              const file = [...data.files].find((f) =>
                f.type.startsWith('image/'),
              );
              if (!file || data.getData('text/plain')) return;
              event.preventDefault();
              if (file.size > 20 * 1024 * 1024) {
                setError('That image is larger than 20 MB.');
                return;
              }
              const reader = new FileReader();
              reader.onload = () =>
                void file.arrayBuffer().then((buffer) => {
                  setImage({
                    bytes: new Uint8Array(buffer),
                    preview: reader.result as string,
                  });
                  setSelected(-1);
                  setError(null);
                });
              reader.readAsDataURL(file);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Backspace' && image && !query) setImage(null);
              if (event.key === 'Enter' && event.shiftKey && pageAsk) {
                event.preventDefault();
                void run(undefined, true);
              }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                setSelected((current) =>
                  Math.max(
                    -1,
                    Math.min(
                      pageAsk ? 0 : results.length - 1,
                      current + (event.key === 'ArrowDown' ? 1 : -1),
                    ),
                  ),
                );
              }
            }}
          />
        </span>
        <button type="submit" aria-label="Navigate or search">
          <ArrowUpRight size={18} />
        </button>
      </form>
      <p
        className={image || chat ? 'command-hint' : 'sr-only'}
        id="command-hint"
      >
        {image && chat
          ? `Enter to ask ${provider} about this image.`
          : image
            ? 'Enter to search this image with Google Lens. Backspace removes it.'
            : pageAsk
              ? `Enter to ask ${provider} on ${chat?.host}. Shift+Enter to ask about this page.`
              : chat
                ? `Enter to ask ${provider} on ${chat?.host}.`
                : `Enter to browse or search ${state.settings.searchEngine}. Use ↓ to choose a match.`}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div
        ref={list}
        id="command-results"
        role="listbox"
        aria-label="Matching tabs, saved pages and commands"
      >
        {results.map((entry, index) => {
          const Icon =
            entry.kind === 'command'
              ? (commandIcons[entry.id] ?? ArrowUpRight)
              : matchIcons[entry.kind];
          const hint =
            entry.kind === 'command'
              ? state.settings.shortcuts[
                  commands.find((c) => c.id === entry.id)?.action ?? ''
                ]
              : matchLabels[entry.kind];
          return (
            <button
              id={`result-${index}`}
              key={`${entry.kind}-${entry.id}`}
              role="option"
              aria-selected={index === selected}
              className="command-result"
              title={entry.url || entry.title}
              onClick={() => void run(entry)}
            >
              <Icon size={16} aria-hidden="true" />
              <span className="result-copy">
                <strong>{entry.title}</strong>
                {entry.url && (
                  <small title={entry.url}>
                    {entry.url === NEW_TAB_URL ? 'Drift new tab' : entry.url}
                  </small>
                )}
              </span>
              {hint && <span className="result-kind">{hint}</span>}
            </button>
          );
        })}
        {chat && (
          <button
            role="option"
            aria-selected={false}
            className="command-result"
            onClick={() => void run()}
          >
            <span className="result-copy">
              <strong>Ask {provider}</strong>
              <small>{chat?.prompt || chat.host}</small>
            </span>
            <span className="result-kind">{chat?.host}</span>
          </button>
        )}
        {pageAsk && (
          <button
            id="result-0"
            role="option"
            aria-selected={selected === 0}
            className="command-result"
            onClick={() => void run(undefined, true)}
          >
            <span className="result-copy">
              <strong>Ask {provider} about this page</strong>
              <small>
                {pageSite} · {chat?.prompt || 'Summarize this page'}
              </small>
            </span>
            <span className="result-kind">{chat?.host}</span>
          </button>
        )}
        {results.length === 0 && !chat && (
          <p className="empty-state">
            {image
              ? 'Add words to narrow the search, or press Enter.'
              : 'No saved matches. Press Enter to browse or search.'}
          </p>
        )}
      </div>
    </>
  );
}
