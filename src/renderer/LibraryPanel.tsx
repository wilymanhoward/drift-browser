import './library.css';
import { useMemo, useRef, useState } from 'react';
import {
  Bookmark as BookmarkIcon,
  Clock,
  Folder,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Bookmark,
  HistoryEntry,
  BrowserState,
  LibraryData,
} from '../shared/browser';
import { NEW_TAB_URL, isWebURL } from '../shared/navigation';
import { fuzzyScore } from '../shared/search';

export default function LibraryPanel({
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
  const search = useRef<HTMLInputElement>(null);
  const searchLabel =
    kind === 'history' ? 'Search history' : 'Search bookmarks';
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
  const [page, setPage] = useState(0);
  const pageSize = 100;
  const entries = useMemo(
    () =>
      !query.trim()
        ? kind === 'history'
          ? library.history
          : library.bookmarks
        : kind === 'history'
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
  const start =
    Math.min(page, Math.max(0, Math.ceil(entries.length / pageSize) - 1)) *
    pageSize;
  const folders = useMemo(() => {
    const groups = new Map<string, Bookmark[]>();
    if (kind === 'bookmarks')
      for (const item of entries as Bookmark[]) {
        const group = groups.get(item.folder);
        if (group) group.push(item);
        else groups.set(item.folder, [item]);
      }
    return groups;
  }, [entries, kind]);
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
        <div className="library-search">
          <Search size={15} aria-hidden="true" />
          <input
            ref={search}
            autoFocus={!draft}
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(event) => {
              setPage(0);
              setQuery(event.target.value);
            }}
          />
          {query && (
            <button
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                setPage(0);
                search.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
        {kind === 'history' ? (
          <button
            className="text-button"
            disabled={!library.history.length}
            onClick={() => void mutate(() => window.drift.clearHistory())}
          >
            Clear history
          </button>
        ) : !draft ? (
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
        ) : null}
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
          <h2>{draft.id ? 'Edit bookmark' : 'New bookmark'}</h2>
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
            <button
              type="button"
              className="text-button"
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
            <button type="submit" className="text-button primary">
              Save bookmark
            </button>
          </div>
        </form>
      )}
      {kind === 'history' && entries.length > pageSize && (
        <nav className="history-pages" aria-label="History pages">
          <button
            className="text-button"
            disabled={!start}
            onClick={() => setPage(start / pageSize - 1)}
          >
            Previous
          </button>
          <span aria-live="polite">
            {start + 1}–{Math.min(entries.length, start + pageSize)} of{' '}
            {entries.length}
          </span>
          <button
            className="text-button"
            disabled={start + pageSize >= entries.length}
            onClick={() => setPage(start / pageSize + 1)}
          >
            Next
          </button>
        </nav>
      )}
      <div className="library-list" key={start}>
        {!draft && entries.length === 0 && (
          <p className="empty-state">
            {query
              ? 'No matching pages.'
              : kind === 'history'
                ? 'Pages you visit will appear here.'
                : 'Save a page to begin your bookmarks.'}
          </p>
        )}
        {kind === 'bookmarks'
          ? Array.from(folders, ([folder, items]) => (
              <section key={folder}>
                <h2>
                  <Folder size={14} />
                  {folder}
                </h2>
                {items.map((item) => (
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
          : (entries as HistoryEntry[])
              .slice(start, start + pageSize)
              .map((item) => (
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
