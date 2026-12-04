import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, CSSProperties } from 'react';
import {
  X,
  Search,
  Bookmark as BookmarkIcon,
  Clock,
  ArrowUpRight,
  Folder,
  Trash2,
  Pencil,
} from 'lucide-react';
import type {
  Bookmark,
  HistoryEntry,
  BrowserAction,
  BrowserState,
  LibraryData,
  OverlayEvent,
} from '../shared/browser';
import {
  claudePrefix,
  claudeURL,
  isWebURL,
  NEW_TAB_URL,
  SETTINGS_URL,
  resolveInput,
} from '../shared/navigation';
import { fuzzyScore, searchEntries } from '../shared/search';
import type { SearchEntry } from '../shared/search';
import Shields from './Shields';
import Settings from './Settings';
import Workspaces from './Workspaces';
import Downloads from './Downloads';
import { ExtensionsPanel } from './Extensions';
import { searchTemplate } from '../shared/settings';
import BrowserMenu from './BrowserMenu';

function Modal({
  label,
  close,
  children,
  pageBounds,
}: {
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
      className={`chrome-dialog ${pageBounds ? 'settings-dialog' : ''}`}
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
          <h1>{label}</h1>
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
}: {
  event: OverlayEvent;
  state: BrowserState;
}) {
  const [library, setLibrary] = useState<LibraryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (event.kind === 'menu') return;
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
              : event.kind === 'shields'
                ? 'Shields'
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
        {event.kind === 'workspaces' ? (
          <Workspaces state={state} />
        ) : event.kind === 'downloads' ? (
          <Downloads />
        ) : event.kind === 'settings' ? (
          <Settings state={state} />
        ) : event.kind === 'shields' ? (
          <Shields />
        ) : event.kind === 'extensions' ? (
          <ExtensionsPanel state={state} />
        ) : !library ? (
          <p role="status">Loading saved pages…</p>
        ) : event.kind === 'command' ? (
          <CommandBar event={event} state={state} library={library} />
        ) : (
          <LibraryPanel
            kind={event.kind}
            state={state}
            library={library}
            refresh={async () => setLibrary(await window.drift.getLibrary())}
          />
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
  useEffect(() => {
    setQuery(event.query);
    setSelected(-1);
    setImage(null);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }, [event]);
  const commands: {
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
    { id: 'workspaces', title: 'Manage workspaces', action: 'show-workspaces' },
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
  const entries: SearchEntry[] = [
    ...state.tabs.map((tab) => ({
      id: tab.id,
      kind: 'tab' as const,
      title: tab.title || 'New tab',
      url: tab.url,
    })),
    ...library.bookmarks.map((item) => ({
      ...item,
      kind: 'bookmark' as const,
    })),
    ...library.history.map((item) => ({
      ...item,
      id: item.url,
      kind: 'history' as const,
    })),
    ...commands.map((command) => ({
      id: command.id,
      title: command.title,
      kind: 'command' as const,
      url: '',
    })),
  ];
  // Text only: with an image chip the bar stays a Lens search.
  const claude = claudeURL(query);
  const prefix = claudePrefix(query);
  // The colored copy behind the input follows it when long text scrolls.
  const syncMirror = () => {
    if (mirror.current && input.current)
      mirror.current.scrollLeft = input.current.scrollLeft;
  };
  useEffect(syncMirror);
  const results = image || claude ? [] : searchEntries(entries, query);
  // On a web page, "/claude" can also take the page along.
  const pageAsk = !!claude && !image && isWebURL(state.url);
  const pageSite = pageAsk ? new URL(state.url).host : '';
  const run = async (entry?: SearchEntry, aboutPage = false) => {
    setError(null);
    try {
      if (aboutPage) {
        await window.drift.claudePage(query);
      } else if (image && claude && !entry) {
        await window.drift.claude(image.bytes, query);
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
          entry?.url ?? claude ?? query,
          searchTemplate(state.settings),
        );
        await window.drift.navigate(target);
      }
    } catch {
      setError(
        aboutPage
          ? 'This page could not be read for Claude.'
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
        <span className={`query-field${prefix ? ' claude' : ''}`}>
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
            aria-expanded={results.length > 0 || !!claude}
            aria-controls="command-results"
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
      <p className="command-hint">
        {image && claude
          ? 'Enter to ask Claude about this image.'
          : image
            ? 'Enter to search this image with Google Lens. Backspace removes it.'
            : pageAsk
              ? 'Enter to ask Claude on claude.ai. Shift+Enter to ask about this page.'
              : claude
                ? 'Enter to ask Claude on claude.ai.'
                : `Enter to browse or search ${state.settings.searchEngine}. Use ↓ to choose a match.`}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div
        id="command-results"
        role="listbox"
        aria-label="Matching tabs and saved pages"
      >
        {results.map((entry, index) => (
          <button
            id={`result-${index}`}
            key={`${entry.kind}-${entry.id}`}
            role="option"
            aria-selected={index === selected}
            className="command-result"
            onClick={() => void run(entry)}
          >
            <span className="result-copy">
              <strong>{entry.title}</strong>
              {entry.url && (
                <small>
                  {entry.url === NEW_TAB_URL ? 'Drift new tab' : entry.url}
                </small>
              )}
            </span>
            <span className="result-kind">{entry.kind}</span>
          </button>
        ))}
        {claude && (
          <button
            role="option"
            aria-selected={false}
            className="command-result"
            onClick={() => void run()}
          >
            <span className="result-copy">
              <strong>Ask Claude</strong>
              <small>
                {query.trim().replace(/^\/claude\s*/i, '') || 'claude.ai'}
              </small>
            </span>
            <span className="result-kind">claude</span>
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
              <strong>Ask Claude about this page</strong>
              <small>
                {pageSite} �{' '}
                {query.trim().replace(/^\/claude\s*/i, '') ||
                  'Summarize this page'}
              </small>
            </span>
            <span className="result-kind">claude</span>
          </button>
        )}
        {results.length === 0 && !claude && (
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
function LibraryPanel({
  kind,
  state,
  library,
  refresh,
}: {
  kind: 'history' | 'bookmarks';
  state: BrowserState;
  library: LibraryData;
  refresh: () => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<{
    id?: string;
    url: string;
    title: string;
    folder: string;
  } | null>(() =>
    kind === 'bookmarks' && state.url === NEW_TAB_URL
      ? { url: '', title: '', folder: 'Bookmarks' }
      : null,
  );
  const [error, setError] = useState<string | null>(null);
  const entries = useMemo(
    () =>
      kind === 'history'
        ? library.history.filter(
            (item) => fuzzyScore(query, `${item.title} ${item.url}`) >= 0,
          )
        : library.bookmarks.filter(
            (item) =>
              fuzzyScore(query, `${item.folder} ${item.title} ${item.url}`) >=
              0,
          ),
    [kind, library, query],
  );
  const mutate = async (task: () => Promise<void>) => {
    setError(null);
    try {
      await task();
      await refresh();
    } catch {
      setError(
        'The change could not be saved. Check the address and storage status.',
      );
    }
  };
  return (
    <>
      <div className="library-tools">
        <input
          autoFocus={!draft}
          aria-label={
            kind === 'history' ? 'Search history' : 'Search bookmarks'
          }
          placeholder={
            kind === 'history' ? 'Search history' : 'Search bookmarks'
          }
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {kind === 'history' ? (
          <button
            className="text-button"
            disabled={!library.history.length}
            onClick={() => void mutate(() => window.drift.clearHistory())}
          >
            Clear history
          </button>
        ) : (
          <button
            className="text-button"
            onClick={() => {
              const existing = library.bookmarks.find(
                (item) => item.url === state.url,
              );
              setDraft(
                existing ?? {
                  url: isWebURL(state.url) ? state.url : '',
                  title: isWebURL(state.url) ? state.title || state.url : '',
                  folder: 'Bookmarks',
                },
              );
            }}
          >
            {isWebURL(state.url) ? 'Bookmark this page' : 'Add bookmark'}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {draft && (
        <form
          className="bookmark-editor"
          onSubmit={(event) => {
            event.preventDefault();
            void mutate(async () => {
              await window.drift.bookmark({
                type: 'save',
                ...(draft.id ? { id: draft.id } : {}),
                url: draft.url,
                title: draft.title,
                folder: draft.folder,
              });
              setDraft(null);
            });
          }}
        >
          <label>
            Address
            <input
              aria-label="Bookmark address"
              autoFocus
              value={draft.url}
              onChange={(event) =>
                setDraft({ ...draft, url: event.target.value })
              }
              required
              maxLength={8192}
            />
          </label>
          <label>
            Title
            <input
              aria-label="Bookmark title"
              value={draft.title}
              onChange={(event) =>
                setDraft({ ...draft, title: event.target.value })
              }
              required
              maxLength={1024}
            />
          </label>
          <label>
            Folder
            <input
              aria-label="Bookmark folder"
              value={draft.folder}
              onChange={(event) =>
                setDraft({ ...draft, folder: event.target.value })
              }
              maxLength={80}
            />
          </label>
          <div>
            <button type="submit" className="text-button primary">
              Save bookmark
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <div className="library-list">
        {entries.length === 0 && (
          <p className="empty-state">
            {query
              ? 'No matching pages.'
              : kind === 'history'
                ? 'Pages you visit will appear here.'
                : 'Save a page to begin your bookmarks.'}
          </p>
        )}
        {kind === 'bookmarks'
          ? [
              ...new Set((entries as Bookmark[]).map((item) => item.folder)),
            ].map((folder) => (
              <section key={folder}>
                <h2>
                  <Folder size={14} />
                  {folder}
                </h2>
                {(entries as Bookmark[])
                  .filter((item) => item.folder === folder)
                  .map((item) => (
                    <div className="library-row" key={item.id}>
                      <button
                        className="saved-page"
                        onClick={() =>
                          void window.drift
                            .navigate(item.url)
                            .catch(() =>
                              setError('This bookmark could not be opened.'),
                            )
                        }
                      >
                        <BookmarkIcon size={16} />
                        <span>
                          <strong>{item.title}</strong>
                          <small>{item.url}</small>
                        </span>
                      </button>
                      <button
                        aria-label={`Edit ${item.title}`}
                        title="Edit bookmark"
                        onClick={() => setDraft(item)}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        aria-label={`Remove ${item.title}`}
                        title="Remove bookmark"
                        onClick={() =>
                          void mutate(() =>
                            window.drift.bookmark({
                              type: 'remove',
                              id: item.id,
                            }),
                          )
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
              </section>
            ))
          : (entries as HistoryEntry[]).map((item) => (
              <div className="library-row" key={item.url}>
                <button
                  className="saved-page"
                  onClick={() =>
                    void window.drift
                      .navigate(item.url)
                      .catch(() =>
                        setError('This history entry could not be opened.'),
                      )
                  }
                >
                  <Clock size={16} />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.url}</small>
                  </span>
                </button>
                <time>{new Date(item.lastVisited).toLocaleDateString()}</time>
              </div>
            ))}
      </div>
    </>
  );
}
