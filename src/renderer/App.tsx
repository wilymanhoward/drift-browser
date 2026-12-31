import {
  memo,
  useCallback,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type {
  CSSProperties,
  DragEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Globe,
  LoaderCircle,
  Minus,
  RotateCw,
  Square,
  Copy,
  X,
  Plus,
  PanelLeftOpen,
  PanelLeftClose,
  PanelRightOpen,
  PanelRightClose,
  Volume2,
  VolumeX,
  CircleAlert,
  Settings as SettingsIcon,
  Pin,
  Moon,
  Search,
  Star,
  Menu as MenuIcon,
  VenetianMask,
  Download,
} from 'lucide-react';
import type {
  BrowserAction,
  BrowserState,
  DriftAPI,
  SidebarUpdate,
  TabCommand,
  TabState,
  OverlayEvent,
} from '../shared/browser';
import {
  GROUP_COLORS,
  workspaceRows,
  SPLIT_TOOLBAR_HEIGHT,
  SIDEBAR_SLIDE,
} from '../shared/browser';
import { DEFAULT_WORKSPACE } from '../shared/power';
import Overlay from './Overlay';
import { useDownloads } from './useDownloads';
import { PanelBoundary, Settings } from './Panels';
import FindBar from './FindBar';
import { ExtensionActions, ExtensionsButton } from './Extensions';
import { NEW_TAB_URL, SETTINGS_URL, isWebURL } from '../shared/navigation';

declare global {
  interface Window {
    drift: DriftAPI;
  }
}
function DriftMark({ size = 16 }: { size?: number }) {
  return (
    <svg
      className="drift-mark"
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="currentColor"
    >
      <path d="M2 34a30 30 0 1 1 60 0C33 21 35 46 2 34M3 39C35 51 35 27 61 39A30 30 0 0 1 3 39" />
    </svg>
  );
}
function Favicon({ tab }: { tab: TabState }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (tab.loading) return <LoaderCircle size={16} className="spinner" />;
  if (tab.url === SETTINGS_URL) return <SettingsIcon size={16} />;
  if (tab.url === NEW_TAB_URL) return <DriftMark />;
  if (tab.favicon && failed !== tab.favicon)
    return (
      <img
        className="favicon"
        src={tab.favicon}
        alt=""
        draggable={false}
        referrerPolicy="no-referrer"
        onError={() => setFailed(tab.favicon)}
      />
    );
  return <Globe size={16} />;
}
const title = (tab: TabState) =>
  tab.title || (tab.loading ? 'Opening page…' : tab.url || 'No page open');

interface TabRowActions {
  hoverCard: (id: string, row: HTMLElement) => void;
  dismissCard: (delay?: number) => void;
  startDrag: (event: DragEvent<HTMLDivElement>, tab: TabState) => void;
  endDrag: (id: string) => void;
  tabCommand: (command: TabCommand) => void;
}
// Shell snapshots cross IPC as fresh objects. Primitive tab props let React
// reuse every unaffected row, including its icon, close button and listeners.
const TabRow = memo(function TabRow({
  active,
  color,
  actions,
  showDetails,
  ...tab
}: TabState & {
  active: boolean;
  color?: string;
  actions: TabRowActions;
  showDetails: boolean;
}) {
  const { hoverCard, dismissCard, startDrag, endDrag, tabCommand } = actions;
  return (
    <div
      role="presentation"
      className={`tab-row ${active ? 'active' : ''} ${tab.pinned ? 'essential' : 'regular'} ${tab.unloaded ? 'sleeping' : ''} ${color ? 'grouped' : ''}`}
      style={
        color
          ? ({
              '--group': color,
            } as CSSProperties)
          : undefined
      }
      data-tab-id={tab.id}
      data-group-id={color ? tab.groupId : undefined}
      draggable
      onMouseEnter={(event) => hoverCard(tab.id, event.currentTarget)}
      onMouseLeave={() => dismissCard(120)}
      onMouseDown={(event) => {
        dismissCard();
        // A wheel press on a scrolling list starts autoscroll, which
        // swallows the middle click that closes the tab.
        if (event.button === 1) event.preventDefault();
      }}
      onDragStart={(event) => startDrag(event, tab)}
      onDragEnd={() => endDrag(tab.id)}
      onAuxClick={(event) => {
        if (event.button === 1) {
          event.preventDefault();
          tabCommand({ type: 'close', id: tab.id });
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        tabCommand({ type: 'menu', id: tab.id });
      }}
    >
      <button
        role="tab"
        id={`tab-${tab.id}`}
        aria-selected={active}
        aria-busy={tab.loading}
        aria-description={tab.unloaded ? 'Sleeping' : undefined}
        tabIndex={active ? 0 : -1}
        aria-label={title(tab)}
        className="tab-select"
        onClick={() => tabCommand({ type: 'select', id: tab.id })}
      >
        <Favicon tab={tab} />
        <span className="tab-title">{title(tab)}</span>
        {showDetails && tab.unloaded && (
          <Moon size={12} aria-label="Sleeping" />
        )}
      </button>
      {(tab.audible || tab.muted) && (
        <button
          className="audio"
          aria-label={`${tab.muted ? 'Unmute' : 'Mute'} ${title(tab)}`}
          title={tab.muted ? 'Unmute tab' : 'Mute tab'}
          onClick={() => tabCommand({ type: 'mute', id: tab.id })}
        >
          {tab.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
        </button>
      )}
      {showDetails && (
        <button
          className="tab-close"
          aria-label={`Close ${title(tab)}`}
          title="Close tab"
          onClick={() => tabCommand({ type: 'close', id: tab.id })}
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
});
export default function App() {
  const [state, setState] = useState<BrowserState | null>(null);
  // The default layout starts with an inert, offscreen toolbar. Keep its
  // sliding frame, but wait for the first reveal to mount its controls.
  const [toolbarMounted, setToolbarMounted] = useState(false);
  const latestState = useRef<BrowserState | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<OverlayEvent | null>(null);
  const sidebar = useRef<HTMLElement>(null);
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dragged = useRef<{ id: string; kind: 'tab' | 'group' } | null>(null);
  const dropMark = useRef<HTMLElement | null>(null);
  const cardTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const cardOpen = useRef(false);
  const resizing = useRef(false);
  const splitting = useRef(false);
  const [bookmarkId, setBookmarkId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const downloadState = useDownloads(state);
  const { items: downloads } = downloadState;
  const report = useCallback(
    () => setInputError('The action could not be completed.'),
    [],
  );
  const action = (name: BrowserAction) => {
    void window.drift.action(name).catch(report);
  };
  // Row listeners use refs so a cached row never keeps an old workspace
  // snapshot alive. Keyboard navigation is handled by the list in visual order.
  const rowActions = useMemo(() => {
    const clearDrop = () => {
      if (dropMark.current) delete dropMark.current.dataset.drop;
      dropMark.current = null;
    };
    const finishDrag = () => {
      clearDrop();
      dragged.current = null;
      sidebar.current?.removeAttribute('data-pinning');
      sidebar.current?.removeAttribute('data-tab-drag');
    };

    const tabCommand = (command: TabCommand) => {
      void window.drift.tab(command).catch(report);
    };

    // The hover card waits half a second, then follows the cursor from tab to tab
    // without waiting again. The main process draws it over the page.
    const hoverCard = (id: string, row: HTMLElement) => {
      clearTimeout(cardTimer.current);
      if (dragged.current) return;
      const send = () => {
        const aside = sidebar.current?.getBoundingClientRect();
        if (!aside || !row.isConnected) return;
        cardOpen.current = true;
        void window.drift
          .tabCard({
            id,
            top: Math.round(row.getBoundingClientRect().top),
            edge: Math.round(
              latestState.current?.sidebarPosition === 'right'
                ? aside.left
                : aside.right,
            ),
          })
          .catch(() => undefined);
      };
      if (cardOpen.current) send();
      else cardTimer.current = setTimeout(send, 500);
    };
    const dismissCard = (delay = 0) => {
      clearTimeout(cardTimer.current);
      const hide = () => {
        cardOpen.current = false;
        void window.drift.tabCard(null).catch(() => undefined);
      };
      if (!cardOpen.current) return;
      if (delay) cardTimer.current = setTimeout(hide, delay);
      else hide();
    };

    const beginTabDrag = (tab: TabState) => {
      dismissCard();
      dragged.current = { kind: 'tab', id: tab.id };
      clearTimeout(hover.current);
      sidebar.current?.setAttribute(
        'data-tab-drag',
        tab.pinned ? 'unpin' : tab.groupId ? 'ungroup' : 'move',
      );
      // Swap the workspace control in place so dragging never shifts a tab.
      sidebar.current?.toggleAttribute('data-pinning', !tab.pinned);
    };
    const startDrag = (event: DragEvent<HTMLDivElement>, tab: TabState) => {
      beginTabDrag(tab);
      // A private type, so no other app (Explorer, a text box)
      // accepts the drop and swallows it.
      event.dataTransfer.setData('application/x-drift-tab', tab.id);
      event.dataTransfer.effectAllowed = 'move';
    };
    const endDrag = (id: string) => {
      // Nothing in Drift took the drop. Whatever the OS reports as
      // the drop effect, the main process checks where the cursor
      // is and only moves the tab if it left this window.
      if (dragged.current?.kind === 'tab' && dragged.current.id === id)
        tabCommand({ type: 'detach', id });
      finishDrag();
    };
    return {
      clearDrop,
      finishDrag,
      beginTabDrag,
      tabCommand,
      hoverCard,
      dismissCard,
      startDrag,
      endDrag,
    };
  }, [report]);
  const { clearDrop, finishDrag, tabCommand, dismissCard } = rowActions;
  const updateSidebar = (update: SidebarUpdate) => {
    void window.drift.sidebar(update).catch(report);
  };
  // The main process hides the auto-hide toolbar once the cursor leaves it,
  // since its drag region never reports hover here.
  const showTopbar = () => {
    void window.drift.sidebar({ topbar: true }).catch(report);
  };
  useEffect(() => {
    let received = false;
    const publish = (next: BrowserState) => {
      latestState.current = next;
      if (next.overlay) clearTimeout(hover.current);
      if (next.topbarVisible) setToolbarMounted(true);
      setState(next);
    };
    const unsubscribe = window.drift.onState((update) => {
      const settings = update.settings ?? latestState.current?.settings;
      const tabs = update.tabs ?? latestState.current?.tabs;
      if (!settings || !tabs) return;
      received = true;
      publish({ ...update, settings, tabs });
    });
    const unsubscribeOverlay = window.drift.onOverlay(setOverlay);
    void window.drift
      .getState()
      .then((next) => {
        if (!received) publish(next);
      })
      .catch(report);
    return () => {
      unsubscribe();
      unsubscribeOverlay();
      clearTimeout(hover.current);
      clearTimeout(cardTimer.current);
    };
  }, []);
  const topInset = state?.topInset;
  const mode = state?.settings.visualMode;
  const railExpanded = state?.sidebar.expanded;
  const railWidth = state?.sidebar.width;
  const lastExpanded = useRef(railExpanded);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const changed =
      lastExpanded.current !== undefined &&
      lastExpanded.current !== railExpanded;
    lastExpanded.current = railExpanded;
    if (!mode || mode === 'performance') {
      root.removeAttribute('data-motion');
      return;
    }
    root.dataset.motion = mode;
    if (
      !changed ||
      state?.compact ||
      state?.htmlFullscreen ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const duration = SIDEBAR_SLIDE[mode];
    root.style.setProperty('--rail-time', duration + 'ms');
    root.setAttribute('data-rail-slide', '');
    const clear = () => root.removeAttribute('data-rail-slide');
    const timer = setTimeout(clear, duration + 32);
    return () => {
      clearTimeout(timer);
      clear();
    };
  }, [mode, railExpanded, railWidth, state?.compact, state?.htmlFullscreen]);
  // Before paint, so the chrome starts moving in the same frame as the bar.
  useLayoutEffect(() => {
    if (topInset !== undefined)
      document.documentElement.style.setProperty('--topinset', `${topInset}px`);
  }, [topInset]);
  const autoHide =
    state?.settings.toolbarLayout === 'top' &&
    state.settings.autoHideTopBar &&
    state.settings.visualMode !== 'performance';
  useLayoutEffect(() => {
    // Eases --topinset only while the bar auto-hides, in step with the page.
    document.documentElement.toggleAttribute('data-topbar-slide', !!autoHide);
  }, [autoHide]);
  const pageURL = state?.url;
  const overlayOpen = state?.overlay;
  useEffect(() => {
    let live = true;
    if (!pageURL || !isWebURL(pageURL)) {
      setBookmarkId(null);
      return;
    }
    void window.drift
      .bookmarkId(pageURL)
      .then((id) => {
        if (live) setBookmarkId(id);
      })
      .catch(() => {
        if (live) setBookmarkId(null);
      });
    return () => {
      live = false;
    };
  }, [pageURL, overlayOpen]);
  useEffect(() => {
    setInputError(null);
  }, [state?.url, state?.activeTabId]);
  useEffect(() => {
    if (!state?.overlay) setOverlay(null);
  }, [state?.overlay]);
  const tabs = state?.tabs;
  const workspaceId = state?.activeWorkspaceId;
  // Layout, download progress and selection updates can all reuse the last
  // ordered tab snapshot. Only rebuild the grid when its input changes.
  const grid = useMemo(() => {
    if (!tabs || workspaceId === undefined) return null;
    const { essentials, rows, members } = workspaceRows(
      tabs,
      workspaceId,
      (t) => t,
    );
    const regular = members.size ? rows.flat() : (rows as TabState[]);
    const listed = essentials.length ? essentials.concat(regular) : regular;
    return { essentials, members, listed };
  }, [tabs, workspaceId]);
  useLayoutEffect(() => {
    // Shortcuts and session restore can activate a tab outside the viewport.
    sidebar.current
      ?.querySelector('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [state?.activeTabId, state?.sidebar.expanded]);
  if (!state || !grid)
    return (
      <aside aria-label="Browser sidebar">
        <p role="status">Opening Drift…</p>
        {inputError && <p role="alert">{inputError}</p>}
      </aside>
    );
  const expanded = state.sidebar.expanded;
  // Pinned and locked icon-only rows never display close buttons.
  // Keep the controls mounted across frequent hover expansion transitions.
  const showDetails =
    expanded || (!state.settings.lockCollapsed && state.settings.hoverExpand);
  const groups = new Map(state.groups.map((group) => [group.id, group]));
  const { essentials, members, listed } = grid;
  const groupOf = (tab: TabState) =>
    tab.pinned || !tab.groupId ? undefined : groups.get(tab.groupId);
  // A folded group hides its tabs, except the one you are on.
  const folded = (tab: TabState) =>
    !!groupOf(tab)?.collapsed && tab.id !== state.activeTabId;
  const visibleTabs = members.size
    ? listed.filter((tab) => !folded(tab))
    : listed;
  const updateDrop = (
    list: HTMLElement,
    hit: Element,
    event: { clientX: number; clientY: number },
    drop: boolean,
    native?: DragEvent<HTMLElement>,
  ) => {
    if (!dragged.current) return;
    const { id, kind } = dragged.current;
    const movingGroup = kind === 'group';
    let mark = hit.closest<HTMLElement>(
      '.tab-row,.tab-group,.workspace-label,.essentials-drop,.pin-divider,.new-tab',
    );
    // The grid has gaps between rows. Treat a gap as an edge of the
    // adjacent row, and the blank space below the list as the end.
    let appendPin = false;
    if (!mark && hit.closest('.tabs')) {
      // Empty cells in the final row of pinned tiles also belong to the grid.
      if (expanded && essentials.length) {
        const lastPin =
          list.querySelectorAll<HTMLElement>('.tab-row.essential')[
            essentials.length - 1
          ];
        if (
          lastPin &&
          event.clientY <= lastPin.getBoundingClientRect().bottom
        ) {
          for (const dx of [-5, 5]) {
            const tile = document
              .elementFromPoint(event.clientX + dx, event.clientY)
              ?.closest<HTMLElement>('.tab-row.essential');
            if (tile && list.contains(tile)) {
              mark = tile;
              break;
            }
          }
          if (!mark) {
            mark = lastPin;
            appendPin = true;
          }
        }
      }
      if (!mark)
        for (const offset of [-3, 3]) {
          const near = document
            .elementFromPoint(event.clientX, event.clientY + offset)
            ?.closest<HTMLElement>('.tab-row,.tab-group,.workspace-label');
          if (near && list.contains(near)) {
            mark = near;
            break;
          }
        }
      mark ??= list.querySelector<HTMLElement>('.new-tab');
    }
    if (!mark || (movingGroup && mark.matches('.essential,.essentials-drop'))) {
      clearDrop();
      return;
    }
    if (native) {
      native.preventDefault();
      native.dataTransfer.dropEffect = 'move';
    }
    let command: Extract<TabCommand, { type: 'place' | 'move-group' }>;
    const type = movingGroup ? 'move-group' : 'place';
    const sourceId = movingGroup ? members.get(id)?.[0].id : id;
    let hint: string;
    const target = mark.dataset.tabId;
    if (movingGroup && mark.dataset.groupId) {
      // Snap to the outside of the whole folder, including any visible children.
      const other = mark.dataset.groupId;
      const block = members.get(other);
      if (!block || other === id) {
        clearDrop();
        return;
      }
      const selector = '[data-group-id="' + CSS.escape(other) + '"]';
      const nodes = list.querySelectorAll<HTMLElement>(selector);
      const first = nodes[0],
        last = nodes[nodes.length - 1];
      const rect = mark.getBoundingClientRect();
      const delta = event.clientY - rect.top - rect.height / 2;
      const before =
        mark === first
          ? Math.abs(delta) < 3
            ? listed.findIndex((t) => t.id === sourceId) >
              listed.indexOf(block[0])
            : delta < 0
          : event.clientY <
            (first.getBoundingClientRect().top +
              last.getBoundingClientRect().bottom) /
              2;
      mark = before ? first : last;
      command = {
        type: 'move-group',
        id,
        position: before ? 'before' : 'after',
        target: block[0].id,
      };
      hint = command.position;
    } else if (target) {
      const rect = mark.getBoundingClientRect();
      const horizontal = expanded && mark.classList.contains('essential');
      const delta = horizontal
        ? event.clientX - rect.left - rect.width / 2
        : event.clientY - rect.top - rect.height / 2;
      const before = appendPin
        ? false
        : Math.abs(delta) < 3
          ? listed.findIndex((t) => t.id === sourceId) >
            listed.findIndex((t) => t.id === target)
          : delta < 0;
      command = {
        type,
        id,
        position: before ? 'before' : 'after',
        target,
      };
      hint = target === id ? '' : command.position;
    } else if (mark.dataset.groupLast) {
      command = {
        type: 'place',
        id,
        position: 'after',
        target: mark.dataset.groupLast,
      };
      hint = 'group';
    } else {
      const position = mark.classList.contains('essentials-drop')
        ? 'pin'
        : mark.classList.contains('new-tab')
          ? 'end'
          : 'start';
      command =
        position === 'pin'
          ? { type: 'place', id, position }
          : { type, id, position };
      hint = position;
    }
    if (drop) {
      finishDrag();
      if (hint) tabCommand(command);
    } else if (mark !== dropMark.current || mark.dataset.drop !== hint) {
      clearDrop();
      if (hint) {
        mark.dataset.drop = hint;
        dropMark.current = mark;
      }
    }
  };
  const handleTabDrag = (event: DragEvent<HTMLElement>) => {
    updateDrop(
      event.currentTarget,
      event.target as Element,
      event,
      event.type === 'drop',
      event,
    );
  };
  const pullTab = (down: ReactPointerEvent<HTMLElement>) => {
    if (down.pointerType !== 'mouse' || down.button !== 0 || dragged.current)
      return;
    const target = down.target as Element;
    const row = target.closest<HTMLElement>('.tab-row');
    if (!row || target.closest('.audio,.tab-close')) return;
    const tab = listed.find((t) => t.id === row.dataset.tabId);
    if (!tab) return;
    const id = tab.id;
    const list = down.currentTarget;
    const strip = list.getBoundingClientRect();
    const scroller = row.closest<HTMLElement>('.tabs')!;
    const { pointerId, screenX, screenY } = down;
    // Keep the original strip in screen coordinates even when dragging the
    // last tab moves this entire window. Capture on the button for a click.
    const originX = screenX - down.clientX;
    const originY = screenY - down.clientY;
    const source = target.closest<HTMLElement>('.tab-select') ?? row;
    source.setPointerCapture(pointerId);
    row.draggable = false;
    const controller = new AbortController();
    const { signal } = controller;
    let active = false;
    let floating = false;
    let scrollFrame = 0;
    const cancelFloat = () => {
      if (floating) tabCommand({ type: 'cancel-float', id });
      floating = false;
    };
    const finish = () => {
      controller.abort();
      cancelAnimationFrame(scrollFrame);
      row.draggable = true;
      if (active) finishDrag();
      if (row.hasPointerCapture(pointerId))
        row.releasePointerCapture(pointerId);
      else if (source.hasPointerCapture(pointerId))
        source.releasePointerCapture(pointerId);
    };
    const cancel = () => {
      cancelFloat();
      finish();
    };
    const place = (clientX: number, clientY: number, drop: boolean) => {
      const hit = document.elementFromPoint(clientX, clientY);
      if (!hit || !list.contains(hit)) return clearDrop();
      updateDrop(list, hit, { clientX, clientY }, drop);
      if (
        drop ||
        !scroller.contains(hit) ||
        scroller.scrollHeight <= scroller.clientHeight
      )
        return;
      const bounds = scroller.getBoundingClientRect();
      const direction =
        clientY < bounds.top + 20 ? -1 : clientY > bounds.bottom - 20 ? 1 : 0;
      if (direction)
        scrollFrame = requestAnimationFrame(() => {
          const before = scroller.scrollTop;
          scroller.scrollTop += direction * 7;
          if (before !== scroller.scrollTop) place(clientX, clientY, false);
        });
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const drop = event.type === 'pointerup';
      if (!active) {
        if (drop) return finish();
        if (Math.hypot(event.screenX - screenX, event.screenY - screenY) < 5)
          return;
        active = true;
        // A completed drag must not also click whichever button it crossed.
        row.setPointerCapture(pointerId);
        rowActions.beginTabDrag(tab);
      }
      cancelAnimationFrame(scrollFrame);
      const x = Math.round(event.screenX),
        y = Math.round(event.screenY);
      const cx = x - originX,
        cy = y - originY;
      const gap = Math.max(
        strip.left - cx,
        cx - strip.right,
        strip.top - cy,
        cy - strip.bottom,
      );
      if (gap > (floating ? 0 : 28)) {
        clearDrop();
        if (drop && !floating) tabCommand({ type: 'float-tab', id, x, y });
        floating = true;
        tabCommand({ type: drop ? 'drop-tab' : 'float-tab', id, x, y });
      } else {
        cancelFloat();
        place(cx, cy, drop);
      }
      if (drop) finish();
    };
    window.addEventListener('pointermove', move, { signal });
    window.addEventListener('pointerup', move, { signal });
    window.addEventListener(
      'pointercancel',
      (e) => {
        if (e.pointerId === pointerId) cancel();
      },
      { signal },
    );
    window.addEventListener(
      'lostpointercapture',
      (e) => {
        if (e.pointerId === pointerId && !row.hasPointerCapture(pointerId))
          cancel();
      },
      { signal },
    );
    window.addEventListener('blur', cancel, { signal });
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && active) {
          e.preventDefault();
          cancel();
        }
      },
      { signal, capture: true },
    );
  };
  const groupHeader = (tab: TabState) => {
    const group = groupOf(tab);
    const tabs = group && members.get(group.id);
    if (!group || tabs?.[0] !== tab) return null;
    const count = tabs.length;
    return (
      <div
        key={`group-${group.id}`}
        className="tab-group"
        data-group-id={group.id}
        data-group-last={tabs[tabs.length - 1].id}
        style={{ '--group': GROUP_COLORS[group.color] } as CSSProperties}
      >
        {renaming === group.id ? (
          <input
            aria-label="Group name"
            defaultValue={group.name}
            maxLength={40}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') setRenaming(null);
            }}
            onBlur={(event) => {
              if (renaming === group.id)
                tabCommand({
                  type: 'group-rename',
                  id: group.id,
                  name: event.currentTarget.value,
                });
              setRenaming(null);
            }}
          />
        ) : (
          <button
            draggable
            onDragStart={(event) => {
              dismissCard();
              clearTimeout(hover.current);
              dragged.current = { kind: 'group', id: group.id };
              sidebar.current?.setAttribute('data-tab-drag', 'group');
              event.dataTransfer.setData('application/x-drift-group', group.id);
              event.dataTransfer.effectAllowed = 'move';
            }}
            onDragEnd={finishDrag}
            aria-expanded={!group.collapsed}
            aria-label={`${group.name} group, ${count} ${count === 1 ? 'tab' : 'tabs'}`}
            title={`${group.name}: click to ${group.collapsed ? 'open' : 'fold'}, drag to move the group, double-click to rename, right-click for color`}
            onClick={(event) => {
              // The second click of a double-click renames instead.
              if (event.detail < 2)
                tabCommand({ type: 'group-toggle', id: group.id });
            }}
            onDoubleClick={() => {
              tabCommand({ type: 'group-toggle', id: group.id });
              setRenaming(group.id);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              tabCommand({ type: 'group-menu', id: group.id });
            }}
          >
            <span className="tab-group-dot" aria-hidden="true" />
            {expanded && <span className="tab-group-name">{group.name}</span>}
            {expanded && group.collapsed && (
              <span className="tab-group-count">{count}</span>
            )}
            {expanded &&
              (group.collapsed ? (
                <ChevronRight size={14} />
              ) : (
                <ChevronDown size={14} />
              ))}
          </button>
        )}
      </div>
    );
  };
  const workspace = state.workspaces.find(
    (w) => w.id === state.activeWorkspaceId,
  )!;
  const addressLabel = (() => {
    if (state.url === NEW_TAB_URL) return 'New tab';
    if (state.url === SETTINGS_URL) return 'Settings';
    try {
      return new URL(state.url).hostname || state.url;
    } catch {
      return state.url;
    }
  })();
  const toggleBookmark = () => {
    if (!isWebURL(state.url)) {
      action('show-bookmarks');
      return;
    }
    void window.drift
      .bookmark(
        bookmarkId
          ? { type: 'remove', id: bookmarkId }
          : {
              type: 'save',
              url: state.url,
              title: state.title || state.url,
              folder: 'Bookmarks',
            },
      )
      .then(() => window.drift.bookmarkId(state.url))
      .then(setBookmarkId)
      .catch(report);
  };
  const firstRegular = essentials.length;
  const hasEssentials = essentials.length > 0;
  const topLayout = state.settings.toolbarLayout === 'top';
  // A menu opened via a shortcut still needs a real anchor for placement.
  // After first use keep controls mounted during both directions of the slide.
  const controls = !topLayout || toolbarMounted || state.overlay === 'menu';
  // Like Brave, a downloads button appears once there is something to show,
  // with a ring for the progress of the downloads still running.
  const running = downloads.filter((d) => !d.done);
  const runningTotal = running.reduce((sum, d) => sum + d.total, 0);
  const progress =
    running.length && running.every((d) => d.total > 0)
      ? running.reduce((sum, d) => sum + d.received, 0) / runningTotal
      : null;
  const downloadsLabel = running.length
    ? `Downloads, ${running.length} in progress${
        progress === null ? '' : `, ${Math.floor(progress * 100)}%`
      }`
    : 'Downloads';
  const downloadsButton = controls && downloads.length > 0 && (
    <button
      className="downloads-button"
      aria-label={downloadsLabel}
      title={downloadsLabel}
      aria-expanded={state.overlay === 'downloads'}
      data-running={
        running.length ? (progress === null ? 'unknown' : 'known') : undefined
      }
      style={{ '--progress': progress ?? 0.25 } as CSSProperties}
      onClick={() => action('show-downloads')}
    >
      <Download size={15} />
    </button>
  );
  const menuButton = controls && (
    <button
      className="browser-menu-trigger"
      aria-label="Browser menu"
      title="Browser menu"
      aria-haspopup="menu"
      aria-expanded={state.overlay === 'menu'}
      onClick={() => action('show-menu')}
    >
      <MenuIcon size={16} />
    </button>
  );
  // Windows-style caption buttons; close turns red on hover, as on Windows 11.
  const windowControls = controls && (
    <div className="window-controls" role="group" aria-label="Window">
      <button
        aria-label="Minimize window"
        title="Minimize"
        onClick={() => action('minimize')}
      >
        <Minus size={15} strokeWidth={1.5} />
      </button>
      <button
        aria-label={state.maximized ? 'Restore window' : 'Maximize window'}
        title={state.maximized ? 'Restore' : 'Maximize'}
        onClick={() => action('maximize')}
      >
        {state.maximized ? (
          <Copy size={12} strokeWidth={1.5} />
        ) : (
          <Square size={11.5} strokeWidth={1.5} />
        )}
      </button>
      <button
        className="close"
        aria-label="Close window"
        title="Close"
        onClick={() => action('close')}
      >
        <X size={15} strokeWidth={1.5} />
      </button>
    </div>
  );
  // Keep the navigation controls together in either layout.
  const navigation = controls && (
    <div className="capsule" role="group" aria-label="Navigation">
      <button
        aria-label="Back"
        title="Back"
        disabled={!state.canGoBack}
        onClick={() => action('back')}
      >
        <ArrowLeft size={16} />
      </button>
      <button
        aria-label="Forward"
        title="Forward"
        disabled={!state.canGoForward}
        onClick={() => action('forward')}
      >
        <ArrowRight size={16} />
      </button>
      <button
        aria-label="Reload"
        title="Reload"
        onClick={() => action('reload')}
      >
        <RotateCw size={15} />
      </button>
    </div>
  );
  const addressButton = controls && (
    <button
      className="url-pill"
      aria-label="Edit web address"
      aria-description={addressLabel}
      aria-haspopup="dialog"
      title={state.url === NEW_TAB_URL ? addressLabel : state.url}
      onClick={() => action('open-command')}
    >
      {state.privateWindow ? (
        <VenetianMask size={16} aria-label="Private window" />
      ) : (
        <Search size={14} />
      )}
      <span>
        {!topLayout && state.url === NEW_TAB_URL ? 'Search' : addressLabel}
      </span>
    </button>
  );
  const bookmarkButton = controls && (
    <button
      className="bookmark-star"
      aria-label={bookmarkId ? 'Remove bookmark' : 'Bookmark this page'}
      title={bookmarkId ? 'Remove bookmark' : 'Bookmark this page'}
      aria-pressed={bookmarkId !== null}
      onClick={toggleBookmark}
    >
      <Star size={14} fill={bookmarkId ? 'currentColor' : 'none'} />
    </button>
  );
  const SidebarIcon =
    state.sidebarPosition === 'right'
      ? state.sidebar.pinned
        ? PanelRightClose
        : PanelRightOpen
      : state.sidebar.pinned
        ? PanelLeftClose
        : PanelLeftOpen;
  const sidebarPin = controls && !state.settings.lockCollapsed && (
    <button
      className="sidebar-pin"
      aria-label={state.sidebar.pinned ? 'Unpin sidebar' : 'Pin sidebar open'}
      title={state.sidebar.pinned ? 'Unpin sidebar' : 'Pin sidebar open'}
      aria-pressed={state.sidebar.pinned}
      onClick={() => updateSidebar({ pinned: !state.sidebar.pinned })}
    >
      <SidebarIcon size={16} />
    </button>
  );

  const error = inputError || state.error || state.storageError;
  // The now-playing card follows the tab playing sound, or else the one
  // paused last in the list.
  let playing: TabState | undefined;
  for (const tab of state.tabs) {
    if (tab.media) playing = tab;
    if (tab.media === 'playing') break;
  }
  const collapse = () => {
    clearTimeout(hover.current);
    hover.current = setTimeout(() => {
      const current = latestState.current;
      if (
        current &&
        !current.overlay &&
        (current.compact || !current.sidebar.pinned) &&
        !resizing.current &&
        !dragged.current &&
        !sidebar.current?.matches(':hover') &&
        (current.compact || !sidebar.current?.contains(document.activeElement))
      )
        updateSidebar({ expanded: false });
    }, 300);
  };
  return (
    <>
      {state.compactPreview?.map((frame, i) => (
        <img
          key={i}
          className="compact-preview"
          onMouseEnter={collapse}
          style={{
            left: frame.bounds.x,
            top: frame.bounds.y,
            width: frame.bounds.width,
            height: frame.bounds.height,
          }}
          src={frame.snapshot}
          alt=""
        />
      ))}
      {state.compact && !state.htmlFullscreen && (
        <div
          className="compact-edge"
          style={{ [state.sidebarPosition]: 0 }}
          onMouseEnter={() => updateSidebar({ expanded: true })}
        />
      )}
      {topLayout &&
        state.settings.autoHideTopBar &&
        !state.topbarVisible &&
        !state.htmlFullscreen && (
          <div className="topbar-hot" onMouseEnter={showTopbar} />
        )}
      {topLayout && (
        <div
          className="topbar"
          role="toolbar"
          aria-label="Browser toolbar"
          hidden={state.htmlFullscreen}
          data-hidden={!state.topbarVisible || undefined}
          inert={!state.topbarVisible}
        >
          {navigation}
          <div className="address">
            {addressButton}
            {bookmarkButton}
          </div>
          {controls && (
            <>
              <ExtensionActions state={state} alignment="bottom left" />
              {state.extensions && (
                <div
                  className="capsule"
                  role="group"
                  aria-label="Extensions menu"
                >
                  <ExtensionsButton />
                </div>
              )}
              <div className="capsule" role="group" aria-label="Sidebar">
                {sidebarPin}
              </div>
              <div className="capsule">
                {downloadsButton}
                {menuButton}
              </div>
              {windowControls}
            </>
          )}
        </div>
      )}
      <aside
        ref={sidebar}
        onPointerDown={pullTab}
        onDragEnter={handleTabDrag}
        onDragOver={handleTabDrag}
        onDrop={handleTabDrag}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            clearDrop();
        }}
        aria-label="Browser sidebar"
        data-side={state.sidebarPosition}
        data-inset={state.settings.contentInset || undefined}
        className={`${expanded ? 'expanded' : 'collapsed'}${state.compact ? ' floating' : ''}`}
        style={{
          position: state.compact ? 'fixed' : 'relative',
          zIndex: 2,
          visibility:
            state.htmlFullscreen ||
            (state.compact && !expanded && !state.overlay)
              ? 'hidden'
              : 'visible',
          right: state.sidebarPosition === 'right' ? 0 : undefined,
          width: expanded ? state.sidebar.width : state.settings.collapsedWidth,
          marginLeft: state.sidebarPosition === 'right' ? 'auto' : 0,
        }}
        onMouseEnter={() => {
          clearTimeout(hover.current);
          if (
            !expanded &&
            (state.compact ||
              (state.settings.hoverExpand && !state.settings.lockCollapsed))
          )
            hover.current = setTimeout(
              () => updateSidebar({ expanded: true }),
              150,
            );
        }}
        onMouseLeave={(event) => {
          const header = event.currentTarget
            .querySelector('header')
            ?.getBoundingClientRect();
          // Electron drag regions can report an exit while the cursor is still in the header.
          if (
            header &&
            event.clientX >= header.left &&
            event.clientX < header.right &&
            event.clientY >= header.top &&
            event.clientY < header.bottom
          )
            return;
          collapse();
        }}
        onBlur={(event) => {
          if (
            !event.currentTarget.contains(event.relatedTarget) &&
            !event.currentTarget.matches(':hover')
          ) {
            collapse();
          }
        }}
      >
        {!topLayout && (
          <>
            <header>
              {expanded && navigation}
              {windowControls}
            </header>
            <div className="sidebar-address">
              {expanded ? (
                <div className="address">
                  {addressButton}
                  {bookmarkButton}
                </div>
              ) : (
                <button
                  className="rail-search"
                  aria-label="Edit web address"
                  title={addressLabel}
                  aria-description={addressLabel}
                  aria-haspopup="dialog"
                  onClick={() => action('open-command')}
                >
                  <Search size={16} />
                </button>
              )}
              {menuButton}
            </div>
            <ExtensionActions
              state={state}
              alignment={
                state.sidebarPosition === 'right'
                  ? 'bottom left'
                  : 'bottom right'
              }
            />
          </>
        )}
        <div className="essentials-drop">
          <button
            className="workspace-trigger"
            aria-label={`Switch workspace, ${workspace.name}${state.privateWindow ? ', private window' : ''}`}
            title={`${workspace.name} · ${state.privateWindow ? 'Private window · ' : ''}Switch workspace`}
            aria-haspopup="dialog"
            aria-expanded={state.overlay === 'workspaces'}
            onClick={() => action('show-workspaces')}
          >
            {state.privateWindow ? (
              <VenetianMask size={18} aria-label="Private window" />
            ) : workspace.icon !== DEFAULT_WORKSPACE.icon ? (
              <span aria-hidden="true" style={{ color: workspace.accent }}>
                {workspace.icon}
              </span>
            ) : (
              <DriftMark size={19} />
            )}
            {expanded && (
              <>
                <span className="workspace-name">{workspace.name}</span>
                <ChevronsUpDown size={14} />
              </>
            )}
          </button>
          <div className="pin-target" aria-hidden="true">
            <Pin size={16} />
            {expanded && <span>Drop to pin</span>}
          </div>
        </div>
        <div
          role="tablist"
          aria-label="Open tabs"
          aria-orientation="vertical"
          aria-owns={visibleTabs.map((tab) => `tab-${tab.id}`).join(' ')}
        />
        <div
          className="tabs"
          onScroll={() => dismissCard()}
          onKeyDown={(event) => {
            const button = event.target as HTMLElement;
            if (button.getAttribute('role') !== 'tab') return;
            const current = visibleTabs.findIndex(
              (t) => 'tab-' + t.id === button.id,
            );
            if (current === -1) return;
            const tab = visibleTabs[current];
            if (
              event.key === 'ContextMenu' ||
              (event.shiftKey && event.key === 'F10')
            ) {
              event.preventDefault();
              tabCommand({ type: 'menu', id: tab.id });
              return;
            }
            if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
              event.preventDefault();
              tabCommand({
                type: 'move',
                id: tab.id,
                index: state.tabs.findIndex(
                  (t) =>
                    t.id ===
                    visibleTabs[
                      Math.max(
                        0,
                        Math.min(
                          visibleTabs.length - 1,
                          current + (event.key === 'ArrowUp' ? -1 : 1),
                        ),
                      )
                    ].id,
                ),
              });
              return;
            }
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? visibleTabs.length - 1
                  : event.key === 'ArrowUp'
                    ? (current - 1 + visibleTabs.length) % visibleTabs.length
                    : event.key === 'ArrowDown'
                      ? (current + 1) % visibleTabs.length
                      : null;
            if (next !== null) {
              event.preventDefault();
              tabCommand({ type: 'select', id: visibleTabs[next].id });
              const buttons =
                sidebar.current?.querySelectorAll<HTMLButtonElement>(
                  '[role=tab]',
                );
              buttons?.[next]?.focus();
            }
          }}
        >
          {listed.map((tab, index) => [
            !expanded && hasEssentials && index === firstRegular && (
              <div
                className="pin-divider"
                key="pin-divider"
                aria-hidden="true"
              />
            ),
            expanded && index === firstRegular && (
              <div className="workspace-label" key="workspace-label">
                <span>Tabs</span>
                <span className="workspace-count" title="Unpinned tabs">
                  {listed.length - firstRegular}
                </span>
              </div>
            ),
            groupHeader(tab),
            !folded(tab) && (
              <TabRow
                key={tab.id}
                {...tab}
                showDetails={showDetails && !tab.pinned}
                active={tab.id === state.activeTabId}
                color={
                  groupOf(tab) ? GROUP_COLORS[groupOf(tab)!.color] : undefined
                }
                actions={rowActions}
              />
            ),
          ])}
          <button
            className="new-tab"
            aria-label="New tab"
            title={`New tab (${state.settings.shortcuts['new-tab']})`}
            onClick={() => action('new-tab')}
          >
            <Plus size={17} />
            <span>New tab</span>
            <span className="tab-drop-label" aria-hidden="true" />
            {expanded && <kbd>{state.settings.shortcuts['new-tab']}</kbd>}
          </button>
        </div>
        {playing && (
          <div className="now-playing" role="group" aria-label="Now playing">
            {/* Hovering the record reveals the controls beside the sidebar. */}
            <button
              className={`disc${playing.media === 'playing' ? ' playing' : ''}`}
              aria-label={`${playing.media === 'playing' ? 'Pause' : 'Play'} ${title(playing)}`}
              onClick={() => tabCommand({ type: 'play-pause', id: playing.id })}
              onMouseEnter={(event) => {
                dismissCard();
                const aside = sidebar.current?.getBoundingClientRect();
                const disc = event.currentTarget.getBoundingClientRect();
                if (!aside) return;
                void window.drift
                  .mediaCard({
                    id: playing.id,
                    top: Math.round(disc.top + disc.height / 2),
                    edge: Math.round(
                      state.sidebarPosition === 'right'
                        ? aside.left
                        : aside.right,
                    ),
                  })
                  .catch(() => undefined);
              }}
              onMouseLeave={() =>
                void window.drift.mediaCard(null).catch(() => undefined)
              }
            >
              <span className="vinyl">
                <span className="disc-label">
                  <Favicon tab={playing} />
                </span>
              </span>
            </button>
            {expanded && (
              <button
                className="now-playing-tab"
                title={`Go to ${title(playing)}`}
                onClick={() => tabCommand({ type: 'select', id: playing.id })}
              >
                <span className="tab-title">{title(playing)}</span>
                <small>
                  {playing.media === 'playing' ? 'Playing' : 'Paused'}
                </small>
              </button>
            )}
          </div>
        )}
        {error &&
          (expanded ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : (
            <button
              className="error"
              aria-label={error}
              title={error}
              onClick={() => updateSidebar({ expanded: true })}
            >
              <CircleAlert size={17} />
            </button>
          ))}
        <footer>
          <button
            aria-label="Settings"
            title={`Settings (${state.settings.shortcuts['show-settings']})`}
            onClick={() => action('show-settings')}
          >
            <SettingsIcon size={16} />
          </button>
          {expanded && state.workspaces.length > 1 && (
            <div className="workspace-switcher" aria-label="Workspaces">
              {state.workspaces.map((w) => (
                <button
                  key={w.id}
                  title={w.name}
                  aria-label={`Workspace ${w.name}`}
                  aria-pressed={w.id === workspace.id}
                  style={{
                    color: w.id === workspace.id ? w.accent : undefined,
                  }}
                  onClick={() => {
                    void window.drift
                      .workspace({ type: 'select', id: w.id })
                      .catch(report);
                  }}
                >
                  {w.icon}
                </button>
              ))}
            </div>
          )}
          {!topLayout && downloadsButton}
          {!topLayout && state.extensions && <ExtensionsButton />}
          {!topLayout && expanded && sidebarPin}
        </footer>
        <span role="status" className="sr-only">
          {state.loading
            ? 'Loading page…'
            : state.error
              ? 'Unable to load page'
              : 'Ready'}
        </span>
        {expanded && (
          <div
            role="separator"
            tabIndex={0}
            aria-label="Sidebar width"
            aria-orientation="vertical"
            aria-valuemin={208}
            aria-valuemax={360}
            aria-valuenow={state.sidebar.width}
            className="resize-handle"
            style={{
              right: state.sidebarPosition === 'left' ? 0 : undefined,
              left: state.sidebarPosition === 'right' ? 0 : undefined,
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                updateSidebar({
                  width: Math.max(
                    208,
                    Math.min(
                      360,
                      state.sidebar.width +
                        (event.key === 'ArrowRight' ? 8 : -8),
                    ),
                  ),
                });
              }
            }}
            onPointerDown={(event) => {
              resizing.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (resizing.current)
                updateSidebar({
                  width: Math.max(
                    208,
                    Math.min(
                      360,
                      Math.round(
                        state.sidebarPosition === 'left'
                          ? event.clientX
                          : window.innerWidth - event.clientX,
                      ),
                    ),
                  ),
                });
            }}
            onPointerUp={(event) => {
              resizing.current = false;
              event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={() => {
              resizing.current = false;
            }}
          />
        )}
      </aside>
      {state.find && !state.overlay && <FindBar state={state} />}
      {state.split &&
        !state.htmlFullscreen &&
        !state.overlay &&
        !state.compactPreview && (
          <>
            {!state.split.preview && (
              <button
                className="split-close"
                aria-label="Close split view"
                title="Close split view"
                style={{
                  top: `calc(var(--topinset, 0px) + ${(!state.compact && state.settings.contentInset ? 8 : 0) + (state.find ? 48 : 0) + 2}px)`,
                  right:
                    (state.sidebarPosition === 'right'
                      ? state.compact
                        ? 6
                        : expanded
                          ? state.sidebar.width
                          : state.settings.collapsedWidth
                      : 0) +
                    (!state.compact && state.settings.contentInset ? 8 : 0) +
                    4,
                  height: SPLIT_TOOLBAR_HEIGHT - 4,
                }}
                onClick={() => action('split')}
              >
                <X size={15} />
              </button>
            )}
            <div
              role="separator"
              aria-label="Split view width"
              aria-orientation="vertical"
              aria-valuemin={20}
              aria-valuemax={80}
              aria-valuenow={Math.round(state.split.ratio * 100)}
              tabIndex={0}
              className="split-divider"
              style={{
                left: `calc(${(state.sidebarPosition === 'left' ? (state.compact ? 6 : expanded ? state.sidebar.width : state.settings.collapsedWidth) : 0) + (!state.compact && state.settings.contentInset ? 8 : 0)}px + (100vw - ${(state.compact ? 6 : expanded ? state.sidebar.width : state.settings.collapsedWidth) + (!state.compact && state.settings.contentInset ? 16 : 0) + 8}px) * ${state.split.ratio})`,
              }}
              onPointerDown={(e) => {
                splitting.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (splitting.current) {
                  const side = state.compact
                    ? 6
                    : expanded
                      ? state.sidebar.width
                      : state.settings.collapsedWidth;
                  const inset =
                    !state.compact && state.settings.contentInset ? 8 : 0;
                  const x =
                    (state.sidebarPosition === 'left' ? side : 0) + inset;
                  void window.drift
                    .splitRatio(
                      Math.max(
                        0.2,
                        Math.min(
                          0.8,
                          (e.clientX - x) /
                            (window.innerWidth - side - inset * 2 - 8),
                        ),
                      ),
                    )
                    .catch(report);
                }
              }}
              onPointerUp={(e) => {
                splitting.current = false;
                e.currentTarget.releasePointerCapture(e.pointerId);
              }}
              onPointerCancel={() => {
                splitting.current = false;
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  void window.drift
                    .splitRatio(
                      Math.max(
                        0.2,
                        Math.min(
                          0.8,
                          state.split!.ratio +
                            (e.key === 'ArrowRight' ? 0.05 : -0.05),
                        ),
                      ),
                    )
                    .catch(report);
                }
              }}
            />
          </>
        )}
      {state.settings.contentShadow &&
        state.settings.contentInset &&
        !state.compact &&
        !state.htmlFullscreen && (
          <div
            className="content-shadow"
            style={{
              top: 'calc(var(--topinset) + 8px)',
              bottom: 8,
              left:
                8 +
                (state.sidebarPosition === 'left'
                  ? expanded
                    ? state.sidebar.width
                    : state.settings.collapsedWidth
                  : 0),
              right:
                8 +
                (state.sidebarPosition === 'right'
                  ? expanded
                    ? state.sidebar.width
                    : state.settings.collapsedWidth
                  : 0),
            }}
          />
        )}
      {state.url === SETTINGS_URL &&
        (!state.overlay || state.overlay === 'menu') && (
          <div
            className="settings-dialog settings-page"
            role="main"
            aria-label="Settings"
            style={{
              top:
                state.compact || !state.settings.contentInset
                  ? 'var(--topinset)'
                  : 'calc(var(--topinset) + 8px)',
              bottom: state.compact || !state.settings.contentInset ? 0 : 8,
              left:
                (state.compact
                  ? 6
                  : state.sidebarPosition === 'left'
                    ? expanded
                      ? state.sidebar.width
                      : state.settings.collapsedWidth
                    : 0) +
                (!state.compact && state.settings.contentInset ? 8 : 0),
              right:
                (state.sidebarPosition === 'right' && !state.compact
                  ? expanded
                    ? state.sidebar.width
                    : state.settings.collapsedWidth
                  : 0) +
                (!state.compact && state.settings.contentInset ? 8 : 0),
            }}
          >
            <div className="dialog-content">
              <PanelBoundary>
                <Settings state={state} downloads={downloadState} />
              </PanelBoundary>
            </div>
          </div>
        )}
      {overlay && (
        <Overlay
          key={overlay.kind}
          event={overlay}
          state={state}
          downloads={downloadState}
        />
      )}
    </>
  );
}
