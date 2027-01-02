import './settings.css';
import { DownloadHistory } from './Downloads';
import type { DownloadList } from './useDownloads';
import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { Field, Toggle } from './Preference';
import {
  Settings as GeneralIcon,
  Paintbrush,
  Download,
  ImagePlus,
  PanelsTopLeft,
  Home,
  Search,
  Shield,
  KeyRound,
  Compass,
  UserRound,
  Keyboard,
  Code2,
  SlidersHorizontal,
  X,
  Import as ImportIcon,
} from 'lucide-react';
import type { BrowserState, BrowserAction } from '../shared/browser';
import type { Highlight, Settings as Preferences } from '../shared/settings';
import ColorPicker from './ColorPicker';
import './dropdowns.css';
import {
  HIGHLIGHTS,
  DEFAULT_SHORTCUTS,
  APPEARANCE_DEFAULTS,
  PAGE_ZOOM_LEVELS,
} from '../shared/settings';
import { SETTINGS_URL } from '../shared/navigation';
import Workspaces from './Workspaces';
import Shields from './Shields';
import Passwords from './Passwords';
import BrowserImport from './BrowserImport';
import DefaultBrowser from './DefaultBrowser';
import Updates from './Updates';

const Pilot = lazy(() => import('./Pilot'));

const shortcutLabels: Record<string, string> = {
  'open-command': 'Search or enter an address',
  'reopen-tab': 'Reopen closed tab',
  compact: 'Toggle compact mode',
  split: 'Toggle split view',
  devtools: 'Developer tools',
  find: 'Find in page',
  print: 'Print page',
  'zoom-reset': 'Reset zoom',
  fullscreen: 'Toggle fullscreen',
};

function shortcutGroup(key: string) {
  if (key.startsWith('workspace-')) return 'Workspaces';
  if (key.endsWith('-tab')) return 'Tabs';
  if (key.startsWith('zoom-') || ['print', 'find', 'devtools'].includes(key))
    return 'Page tools';
  if (['toggle-sidebar', 'compact', 'split', 'fullscreen'].includes(key))
    return 'Layout';
  return 'Navigation';
}

const shortcutGroups: Record<string, string[]> = {};
for (const key of Object.keys(DEFAULT_SHORTCUTS)) {
  (shortcutGroups[shortcutGroup(key)] ??= []).push(key);
}

const driftMark =
  'M2 34a30 30 0 1 1 60 0C33 21 35 46 2 34M3 39C35 51 35 27 61 39A30 30 0 0 1 3 39';

const WallpaperPreview = memo(function WallpaperPreview({
  mode,
  wallpaper,
}: {
  mode: Preferences['homeBackground'];
  wallpaper: string;
}) {
  return (
    <span
      aria-hidden="true"
      className="wallpaper-preview"
      style={
        mode === 'photo' && wallpaper
          ? { backgroundImage: `url("${wallpaper}")` }
          : undefined
      }
    >
      {(mode !== 'photo' || wallpaper) && (
        <svg
          viewBox="0 0 160 80"
          preserveAspectRatio="xMidYMid slice"
          fill="currentColor"
        >
          {mode === 'horizon' && (
            <>
              <circle cx="118" cy="56" r="8" fill="var(--highlight)" />
              <path opacity=".14" d="M0 50 Q65 75 160 50 V80 H0Z" />
              <path opacity=".18" d="M0 58 Q60 85 160 62 V80 H0Z" />
            </>
          )}
          <path
            fill="var(--highlight)"
            transform="translate(55 23) scale(.13)"
            d={driftMark}
          />
          <rect x="66" y="25" width="38" height="4" rx="2" opacity=".68" />
          <rect
            x="40"
            y="35"
            width="80"
            height="13"
            rx="4"
            fill="var(--surface)"
            stroke="var(--hairline)"
          />
          <circle cx="113" cy="42" r="3" fill="var(--highlight)" />
        </svg>
      )}
      {mode === 'photo' && !wallpaper && <ImagePlus size={20} />}
    </span>
  );
});

function ProfileName() {
  const [name, setName] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void window.drift
      .getProfileName()
      .then((value) => {
        if (live) {
          setName(value);
          setSaved(value);
        }
      })
      .catch(() => setError('Could not load your name.'));
    return () => {
      live = false;
    };
  }, []);
  const save = async (value: string) => {
    try {
      await window.drift.setProfileName(value.trim());
      setName(value.trim());
      setSaved(value.trim());
      setFeedback(value.trim() ? 'Name saved.' : 'Name removed.');
      setError('');
    } catch {
      setError('Could not save your name. Try again.');
    }
  };
  return (
    <form
      className="profile-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save(name);
      }}
    >
      <label htmlFor="profile-name">Greeting name</label>
      <input
        id="profile-name"
        value={name}
        maxLength={48}
        disabled={saved === null}
        placeholder="Your name (optional)"
        autoComplete="off"
        onChange={(e) => {
          setFeedback('');
          setName(e.target.value);
        }}
      />
      <button
        className="text-button primary"
        disabled={saved === null || saved === name.trim()}
        type="submit"
      >
        Save name
      </button>
      {saved && (
        <button
          className="text-button"
          type="button"
          onClick={() => void save('')}
        >
          Remove name
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
    </form>
  );
}
export default function Settings({
  state,
  downloads,
}: {
  state: BrowserState;
  downloads: DownloadList;
}) {
  const [draft, setDraft] = useState(state.settings);
  const [error, setError] = useState('');
  // Out-of-range text in a number field, shown until it is fixed or left.
  const [typed, setTyped] = useState<Partial<Record<string, string>>>({});
  const [category, setCategory] = useState<string>(state.settingsStart);
  const [query, setQuery] = useState('');
  const [previousAppearance, setPreviousAppearance] = useState<
    typeof APPEARANCE_DEFAULTS | null
  >(null);
  const content = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  // The last settings the main process accepted. Each change is applied on top
  // of these, so one invalid field left in the form never blocks the others.
  const saved = useRef(state.settings);
  useEffect(() => {
    const previous = saved.current;
    saved.current = state.settings;
    // Fields the user is still editing keep their text; the rest follow.
    setDraft((current) => {
      const next = { ...current };
      for (const key of Object.keys(state.settings) as (keyof Preferences)[])
        if (
          current[key] === previous[key] ||
          current[key] === state.settings[key] ||
          (key === 'shortcuts' &&
            JSON.stringify(current[key]) === JSON.stringify(previous[key]))
        )
          (next as Record<string, unknown>)[key] = state.settings[key];
      return next;
    });
  }, [state.settings]);
  const term = query.trim().toLowerCase().replaceAll('colour', 'color');
  useEffect(() => {
    const main = content.current;
    if (!main) return;
    main.scrollTo(0, 0);
    if (!term) return;
    const words = term.split(/\s+/);
    const matches = Array.from(
      main.querySelectorAll<HTMLElement>(
        '.preference-row,.toggle-preference,.visual-modes',
      ),
    ).filter((row) => {
      const text = (
        (row.dataset.keywords ?? '') +
        ' ' +
        row.textContent
      ).toLowerCase();
      return words.every((word) => text.includes(word));
    });
    for (const row of matches) row.setAttribute('data-search-match', '');
    const first = matches[0];
    if (
      first &&
      first.getBoundingClientRect().bottom > main.getBoundingClientRect().bottom
    )
      first.scrollIntoView({ block: 'center', behavior: 'instant' });
    return () => {
      for (const row of matches) row.removeAttribute('data-search-match');
    };
  }, [category, term]);
  useEffect(() => {
    search.current?.focus();
  }, []);
  const update = async (patch: Partial<Preferences>) => {
    if (
      Object.keys(patch).some((key) => Object.hasOwn(APPEARANCE_DEFAULTS, key))
    )
      setPreviousAppearance(null);
    setDraft((current) => ({ ...current, ...patch }));
    const next = { ...saved.current, ...patch };
    try {
      await window.drift.settings(next);
      saved.current = next;
      setError('');
      return true;
    } catch {
      setError(
        'Could not save this change. Check the value and make sure each shortcut is unique.',
      );
      return false;
    }
  };
  const tool = async (action: BrowserAction) => {
    try {
      if (!action.startsWith('zoom-')) await window.drift.closeOverlay();
      await window.drift.action(action);
    } catch {
      setError('The browser action could not be completed.');
    }
  };
  const file = async (mode: 'import' | 'export' | 'wallpaper') => {
    try {
      await window.drift.settingsFile(mode);
      setError('');
    } catch {
      setError(
        mode === 'wallpaper'
          ? 'Choose a PNG, JPEG, or WebP file under 3 MB.'
          : 'Could not use that file. Choose a valid Drift settings file or a writable export location.',
      );
    }
  };
  const choice = (
    key:
      | 'theme'
      | 'sidebarPosition'
      | 'density'
      | 'startup'
      | 'searchEngine'
      | 'toolbarLayout',
    label: string,
    options: readonly (string | readonly [string, string])[],
  ) => (
    <Field label={label}>
      <select
        aria-label={label}
        value={draft[key]}
        onChange={(e) => void update({ [key]: e.target.value })}
      >
        {options.map((option) => {
          const [value, text] =
            typeof option === 'string' ? [option, option] : option;
          return (
            <option key={value} value={value}>
              {text[0].toUpperCase() + text.slice(1)}
            </option>
          );
        })}
      </select>
    </Field>
  );
  const number = (
    key:
      | 'collapsedWidth'
      | 'expandedWidth'
      | 'radius'
      | 'unloadMinutes'
      | 'performanceTabLimit'
      | 'maxAwakeTabs',
    label: string,
    min: number,
    max: number,
  ) => (
    <Field label={label}>
      <input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        value={typed[key] ?? draft[key]}
        onChange={(e) => {
          const value = e.target.valueAsNumber;
          // Partial input such as the "2" of "250" waits until it is in range.
          if (Number.isInteger(value) && value >= min && value <= max) {
            setTyped((current) => ({ ...current, [key]: undefined }));
            void update({ [key]: value });
          } else {
            setTyped((current) => ({ ...current, [key]: e.target.value }));
            setError(`${label} must be a whole number from ${min} to ${max}.`);
          }
        }}
        onBlur={() => {
          if (typed[key] === undefined) return;
          setTyped((current) => ({ ...current, [key]: undefined }));
          setError('');
        }}
      />
    </Field>
  );
  const toggle = (
    key:
      | 'glassEffect'
      | 'reduceGraphicsMemory'
      | 'preferDedicatedGPU'
      | 'contentInset'
      | 'contentShadow'
      | 'lockCollapsed'
      | 'autoHideTopBar'
      | 'sleepOnlyWhenLowMemory',
    label: string,
    hint?: string,
  ) => (
    <Toggle
      label={label}
      hint={hint}
      checked={draft[key]}
      onChange={(checked) => void update({ [key]: checked })}
    />
  );
  const sections = [
    {
      id: 'general',
      label: 'General',
      icon: GeneralIcon,
      keywords:
        'default page zoom scale size websites readability startup restore session new tab behavior default browser windows links pdf update version',
      body: (
        <>
          <div className="settings-card settings-fields">
            {choice('startup', 'Startup', [
              ['restore', 'Restore session'],
              ['new-tab', 'New tab'],
            ])}
            <Field
              label="Default page zoom"
              hint="Sites with their own zoom keep it. Reset a site’s zoom to use this default."
            >
              <select
                aria-label="Default page zoom"
                value={draft.defaultZoom}
                onChange={(e) =>
                  void update({ defaultZoom: Number(e.target.value) })
                }
              >
                {PAGE_ZOOM_LEVELS.map((percent) => (
                  <option key={percent} value={percent}>
                    {percent}%
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <h2>Default apps</h2>
          <div className="settings-card settings-fields">
            <DefaultBrowser />
          </div>
          <h2>Software update</h2>
          <div className="settings-card settings-fields">
            <Updates />
          </div>
        </>
      ),
    },
    {
      id: 'profile',
      label: 'Profile',
      icon: UserRound,
      keywords: 'name personal greeting new tab welcome',
      description:
        'Your optional name stays on this device. Drift uses it for greetings on new tabs and leaves it out of private windows and settings exports.',
      body: state.privateWindow ? (
        <p>Open a regular Drift window to edit your profile.</p>
      ) : (
        <ProfileName />
      ),
    },
    {
      id: 'appearance',
      label: 'Look and feel',
      icon: Paintbrush,
      keywords:
        'appearance performance balance visual mode reduce graphics memory ram hardware acceleration cpu gpu video webgl restore defaults reset theme dark light black system accent highlight contrast palette ember champagne glacier aurora sunrise color glass transparency density sidebar position width corner radius inset shadow hover toolbar layout zen safari address top bar hide collapsed minimized lock',
      body: (
        <>
          <h2>Visual mode</h2>
          <div className="settings-card mode-card settings-fields">
            <div
              className="visual-modes"
              role="radiogroup"
              aria-label="Visual mode"
            >
              {(['performance', 'balance', 'appearance'] as const).map(
                (mode) => (
                  <label key={mode}>
                    <input
                      type="radio"
                      name="visual-mode"
                      value={mode}
                      checked={draft.visualMode === mode}
                      onChange={() => void update({ visualMode: mode })}
                    />
                    <span>{mode[0].toUpperCase() + mode.slice(1)}</span>
                  </label>
                ),
              )}
            </div>
            <p className="panel-note" aria-live="polite">
              {draft.visualMode === 'performance'
                ? 'No blur or tab previews. Set the tab limit to 0 to disable this mode’s extra limit.'
                : !draft.glassEffect
                  ? 'Turn on Glass effect to restore translucency.'
                  : draft.visualMode === 'balance'
                    ? 'Light blur with tab previews on hover.'
                    : 'Stronger blur, brighter edges and previews saved as you switch tabs.'}
            </p>
            <p className="panel-note">
              Restart Drift on Windows to apply changes to graphics and memory
              use.
              {draft.visualMode === 'performance' &&
                ' CPU rendering saves memory but can slow scrolling on graphics-heavy sites.'}
            </p>
            {draft.visualMode !== 'appearance' &&
              navigator.platform.startsWith('Win') &&
              (state.privateWindow ? (
                <p className="panel-note">
                  Change graphics memory use in a regular window.
                </p>
              ) : (
                toggle(
                  'reduceGraphicsMemory',
                  'Reduce graphics memory',
                  'Turns off hardware acceleration in Performance and Balance after restart. Video may use more CPU and some 3D sites may stop working.',
                )
              ))}
            {draft.visualMode === 'balance' &&
              !state.privateWindow &&
              !draft.reduceGraphicsMemory &&
              navigator.platform.startsWith('Win') &&
              toggle(
                'preferDedicatedGPU',
                'Prefer dedicated GPU when plugged in',
                'Uses video memory to reduce system RAM on supported PCs. Drift checks power at startup. Restart after unplugging to let Windows choose the GPU and save battery.',
              )}
            {draft.visualMode === 'performance' &&
              number(
                'performanceTabLimit',
                'Untouched background tabs kept awake',
                0,
                50,
              )}
          </div>
          <h2>Toolbar</h2>
          <div className="settings-card settings-fields">
            {choice('toolbarLayout', 'Toolbar layout', [
              ['sidebar', 'Sidebar'],
              ['top', 'Top bar'],
            ])}
            {draft.toolbarLayout === 'top' &&
              toggle(
                'autoHideTopBar',
                'Auto-hide top bar',
                'Show the toolbar only while the pointer is at the top of the window.',
              )}
          </div>
          <h2>Appearance</h2>
          <div className="settings-card settings-fields">
            {choice('theme', 'Theme', ['system', 'light', 'dark', 'black'])}
            <div className="preference-row" data-keywords="color">
              <span>
                <span className="preference-label">Accent</span>
                <small>
                  Button backgrounds, focus outlines and glass tint.
                </small>
              </span>
              <ColorPicker
                label="Accent"
                value={draft.accent}
                onChange={(accent) => void update({ accent })}
              />
            </div>
            <div className="preference-row palette-row" data-keywords="color">
              <span>
                <span className="preference-label">Highlight</span>
                <small>
                  Switches, progress indicators and the new tab sun.
                </small>
              </span>
              {/* Native radios, so arrow keys and screen readers work as usual. */}
              <div
                className="highlight-swatches"
                role="radiogroup"
                aria-label="Highlight"
              >
                {(Object.keys(HIGHLIGHTS) as Highlight[]).map((key) => {
                  const ramp = HIGHLIGHTS[key][state.dark ? 'dark' : 'light'];
                  return (
                    <label key={key} title={HIGHLIGHTS[key].label}>
                      <input
                        type="radio"
                        name="highlight"
                        value={key}
                        checked={draft.highlight === key}
                        onChange={() => void update({ highlight: key })}
                      />
                      <span
                        className="highlight-swatch"
                        aria-hidden="true"
                        style={{
                          background: `linear-gradient(135deg, ${ramp.join(', ')})`,
                        }}
                      />
                      <span>{HIGHLIGHTS[key].label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            {draft.visualMode !== 'performance' &&
              toggle(
                'glassEffect',
                'Glass effect',
                'Use a tinted backdrop and translucent controls.',
              )}
            {choice('density', 'Density', ['comfortable', 'compact'])}
            {number('radius', 'Corner radius', 0, 20)}
            {toggle('contentInset', 'Inset web content')}
            {toggle('contentShadow', 'Content shadow')}
            <div className="preference-row">
              <span>
                Restore appearance defaults
                <small>
                  Keeps your visual mode, toolbar, sidebar and wallpaper.
                </small>
              </span>
              {previousAppearance ? (
                <button
                  className="text-button"
                  type="button"
                  onClick={() => void update(previousAppearance)}
                >
                  Undo reset
                </button>
              ) : (
                <button
                  className="text-button"
                  type="button"
                  disabled={Object.entries(APPEARANCE_DEFAULTS).every(
                    ([key, value]) => draft[key as keyof Preferences] === value,
                  )}
                  onClick={async () => {
                    const previous = Object.fromEntries(
                      Object.keys(APPEARANCE_DEFAULTS).map((key) => [
                        key,
                        saved.current[key as keyof Preferences],
                      ]),
                    ) as typeof APPEARANCE_DEFAULTS;
                    if (await update(APPEARANCE_DEFAULTS))
                      setPreviousAppearance(previous);
                  }}
                >
                  Restore defaults
                </button>
              )}
            </div>
          </div>
          <h2>Sidebar</h2>
          <div className="settings-card settings-fields">
            {choice('sidebarPosition', 'Sidebar position', ['left', 'right'])}
            {number('collapsedWidth', 'Collapsed width', 40, 80)}
            {number('expandedWidth', 'Expanded width', 208, 360)}
            <label className="toggle-preference">
              <input
                type="checkbox"
                aria-label="Expand sidebar on hover"
                checked={draft.hoverExpand && !draft.lockCollapsed}
                onChange={(e) =>
                  void update({
                    hoverExpand: e.target.checked,
                    // Hover can only expand a sidebar that is not kept collapsed.
                    ...(e.target.checked && { lockCollapsed: false }),
                  })
                }
              />
              <span>
                Expand sidebar on hover
                {draft.lockCollapsed && (
                  <small>
                    Turning this on also stops keeping the sidebar collapsed.
                  </small>
                )}
              </span>
            </label>
            {toggle(
              'lockCollapsed',
              'Keep sidebar collapsed',
              'Disables hover expansion and pinning.',
            )}
          </div>
        </>
      ),
    },
    {
      id: 'tabs',
      label: 'Tabs and workspaces',
      icon: PanelsTopLeft,
      keywords:
        'tab management workspace personal work study icon accent pinned essentials unload sleeping timeout minutes memory background awake',
      body: (
        <>
          <h2>Tab unloader</h2>
          <div className="settings-card settings-fields">
            <p className="panel-note">
              Sleeping tabs reload when opened. Active, pinned, split and
              audible tabs stay awake. When memory is low, tabs can sleep after
              one idle minute.
            </p>
            {toggle(
              'sleepOnlyWhenLowMemory',
              'Sleep tabs only when memory is low',
              draft.visualMode === 'performance' &&
                draft.performanceTabLimit > 0
                ? 'The separate limit for untouched pages in Performance mode still applies.'
                : 'Turn off to also sleep tabs after the minutes and limit below.',
            )}
            {!draft.sleepOnlyWhenLowMemory && (
              <>
                {number('unloadMinutes', 'Unload minutes', 1, 1440)}
                {number('maxAwakeTabs', 'Background tabs kept awake', 1, 50)}
              </>
            )}
          </div>
          <h2>Workspaces</h2>
          <div className="settings-card">
            <Workspaces state={state} />
          </div>
        </>
      ),
    },
    {
      id: 'home',
      label: 'Home',
      icon: Home,
      keywords:
        'home new tab wallpaper photo image background favorites glass plain horizon illustration',
      body: (
        <div className="settings-card settings-fields">
          <h2>New tab background</h2>
          <div
            className="home-options"
            role="group"
            aria-label="New tab background"
          >
            {(['horizon', 'plain', 'photo'] as const).map((mode) => (
              <button
                key={mode}
                aria-pressed={draft.homeBackground === mode}
                onClick={() =>
                  void (mode === 'photo' && !draft.wallpaper
                    ? file('wallpaper')
                    : update({ homeBackground: mode }))
                }
              >
                <WallpaperPreview
                  mode={mode}
                  wallpaper={mode === 'photo' ? draft.wallpaper : ''}
                />
                {mode === 'horizon'
                  ? 'Horizon'
                  : mode === 'plain'
                    ? 'Plain'
                    : 'Photo'}
              </button>
            ))}
          </div>
          <p className="panel-note">
            Choose a local PNG, JPEG or WebP up to 3 MB. Your photo also appears
            behind the sidebar.
          </p>
          <div className="dialog-actions">
            <button
              className="text-button"
              onClick={() => void file('wallpaper')}
            >
              Choose wallpaper
            </button>
            <button
              className="text-button"
              disabled={!draft.wallpaper}
              onClick={() =>
                void update({
                  wallpaper: '',
                  homeBackground:
                    draft.homeBackground === 'photo'
                      ? 'horizon'
                      : draft.homeBackground,
                })
              }
            >
              Remove wallpaper
            </button>
          </div>
        </div>
      ),
    },
    {
      id: 'search',
      label: 'Search',
      icon: Search,
      keywords:
        'search engine google duckduckgo brave startpage custom url query address',
      body: (
        <div className="settings-card settings-fields">
          {choice('searchEngine', 'Search engine', [
            'google',
            ['duckduckgo', 'DuckDuckGo'],
            'brave',
            'startpage',
            'custom',
          ])}
          {draft.searchEngine === 'custom' && (
            <Field
              label="Search URL"
              hint="Use an HTTPS address with {query} where the search text goes."
            >
              <input
                aria-label="Custom search URL"
                value={draft.customSearch}
                onChange={(e) =>
                  setDraft({ ...draft, customSearch: e.target.value })
                }
                onBlur={() => void update({ customSearch: draft.customSearch })}
              />
            </Field>
          )}
        </div>
      ),
    },
    {
      id: 'downloads',
      label: 'Download history',
      icon: Download,
      keywords:
        'downloads files history retention timer clear automatic delete days month',
      body: (
        <DownloadHistory
          downloads={downloads}
          state={state}
          save={(downloadRetention) => update({ downloadRetention })}
        />
      ),
    },
    {
      id: 'privacy',
      label: 'Privacy and security',
      icon: Shield,
      keywords:
        'privacy security shields ads trackers fingerprint cookies https dns cloudflare quad9 permissions clear data private window',
      body: <Shields />,
    },
    {
      id: 'passwords',
      label: 'Passwords',
      icon: KeyRound,
      description:
        'Passwords are encrypted with your Windows account and stay on this device.',
      keywords:
        'passwords logins sign in credentials autofill saved accounts never windows hello fingerprint pin',
      body: (
        <div className="settings-card settings-fields">
          {state.privateWindow ? (
            <p className="panel-note">
              Open a regular window to manage saved passwords.
            </p>
          ) : (
            <Passwords />
          )}
        </div>
      ),
    },
    {
      id: 'pilot',
      label: 'Drift Pilot',
      icon: Compass,
      keywords:
        'ai agent claude chatgpt mcp browser control permissions local server session config',
      body: state.privateWindow ? (
        <p>Drift Pilot is unavailable in private windows.</p>
      ) : (
        <Suspense fallback={<p role="status">Loading Drift Pilot…</p>}>
          <Pilot />
        </Suspense>
      ),
    },
    {
      id: 'shortcuts',
      label: 'Keyboard shortcuts',
      icon: Keyboard,
      keywords: 'keyboard shortcuts rebind ctrl alt shift keys bindings',
      body: (
        <div className="settings-card settings-fields">
          <p className="panel-note">
            Use Ctrl, Alt, Shift, letters, digits, comma, =, -, Tab, or F1–F12.
            Bindings must be unique.
          </p>
          {Object.entries(shortcutGroups).map(([group, bindings]) => (
            <div
              className="settings-card settings-fields shortcut-group"
              key={group}
            >
              <h2>{group}</h2>
              {bindings.map((key) => (
                <Field
                  key={key}
                  label={
                    shortcutLabels[key] ??
                    key[0].toUpperCase() + key.slice(1).replaceAll('-', ' ')
                  }
                >
                  <input
                    spellCheck={false}
                    aria-label={`Shortcut ${key}`}
                    value={draft.shortcuts[key]}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        shortcuts: {
                          ...draft.shortcuts,
                          [key]: e.target.value,
                        },
                      })
                    }
                    onBlur={() =>
                      void update({
                        shortcuts: {
                          ...saved.current.shortcuts,
                          [key]: draft.shortcuts[key],
                        },
                      })
                    }
                  />
                </Field>
              ))}
            </div>
          ))}
        </div>
      ),
    },
    {
      id: 'tools',
      label: 'Browser tools',
      icon: SlidersHorizontal,
      keywords:
        'browser tools history bookmarks downloads find print reopen compact split fullscreen zoom',
      body: (
        <div className="settings-card">
          <div className="browser-tool-actions">
            {(
              [
                ['History', 'show-history'],
                ['Bookmarks', 'show-bookmarks'],
                ['Downloads', 'show-downloads'],
                ['Workspaces', 'show-workspaces'],
                ['Find in page', 'find'],
                ['Print page', 'print'],
                ['Reopen closed tab', 'reopen-tab'],
                ['Toggle compact mode', 'compact'],
                ['Toggle split view', 'split'],
                ['Toggle fullscreen', 'fullscreen'],
              ] as const
            ).map(([label, action]) => (
              <button
                key={action}
                aria-label={label}
                className="text-button"
                disabled={
                  (state.url === SETTINGS_URL &&
                    ['find', 'print'].includes(action)) ||
                  (action === 'reopen-tab' && !state.canReopen) ||
                  (action === 'split' &&
                    !state.split &&
                    state.tabs.filter(
                      (t) => t.workspaceId === state.activeWorkspaceId,
                    ).length < 2)
                }
                aria-pressed={
                  action === 'compact'
                    ? state.compact
                    : action === 'split'
                      ? !!state.split
                      : undefined
                }
                onClick={() => void tool(action)}
              >
                <span>{label}</span>
                {state.settings.shortcuts[action] && (
                  <kbd>{state.settings.shortcuts[action]}</kbd>
                )}
              </button>
            ))}
          </div>
          <div className="zoom-tools" aria-label="Page zoom">
            <span>Page zoom</span>
            <button
              aria-label="Zoom out"
              disabled={state.url === SETTINGS_URL || state.zoomPercent <= 25}
              onClick={() => void tool('zoom-out')}
            >
              −
            </button>
            <button
              className="zoom-value"
              aria-label={`Reset zoom (${state.zoomPercent}%)`}
              disabled={state.url === SETTINGS_URL}
              onClick={() => void tool('zoom-reset')}
            >
              {state.zoomPercent}%
            </button>
            <button
              aria-label="Zoom in"
              disabled={state.url === SETTINGS_URL || state.zoomPercent >= 300}
              onClick={() => void tool('zoom-in')}
            >
              +
            </button>
          </div>
          {state.url === SETTINGS_URL && (
            <p className="panel-note">
              Switch to a browsing tab to use page zoom, find, or print.
            </p>
          )}
        </div>
      ),
    },
    {
      id: 'browser-import',
      label: 'Import from browser',
      icon: ImportIcon,
      keywords:
        'import migration browser chrome edge brave vivaldi opera firefox zen chromium bookmarks preferences extensions',
      body: <BrowserImport privateWindow={state.privateWindow} />,
    },
    {
      id: 'advanced',
      label: 'Advanced',
      icon: Code2,
      keywords: 'advanced custom css import export json settings backup',
      body: (
        <>
          <h2>Custom CSS</h2>
          <div className="settings-card settings-fields">
            <p className="panel-note">
              CSS can hide controls or load external resources. Use !important
              when needed to override existing rules. Export a backup before
              changing it.
            </p>
            <textarea
              aria-label="Custom CSS"
              rows={8}
              value={draft.customCSS}
              onChange={(e) =>
                setDraft({ ...draft, customCSS: e.target.value })
              }
            />
            <button
              className="text-button"
              onClick={() => void update({ customCSS: draft.customCSS })}
            >
              Apply CSS
            </button>
          </div>
          <h2>Import and export</h2>
          <div className="settings-card">
            <div className="dialog-actions">
              <button
                className="text-button"
                onClick={() => void file('export')}
              >
                Export settings
              </button>
              <button
                className="text-button"
                onClick={() => void file('import')}
              >
                Import settings
              </button>
            </div>
            <p className="panel-note">
              Imported settings replace current preferences after validation.
            </p>
          </div>
        </>
      ),
    },
  ];
  const words = term.split(/\s+/);
  const visible = term
    ? sections.filter((s) => {
        const text = `${s.label} ${s.keywords}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
    : sections.filter((s) => s.id === category);
  return (
    <div className="settings-shell">
      <nav className="settings-navigation" aria-label="Settings categories">
        <div className="settings-brand">
          <svg
            width="20"
            height="20"
            viewBox="0 0 64 64"
            fill="var(--highlight)"
            aria-hidden="true"
          >
            <path d={driftMark} />
          </svg>
          Settings
        </div>
        <div className="settings-search">
          <Search size={16} />
          <input
            ref={search}
            aria-label="Find in Settings"
            placeholder="Search settings"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.preventDefault();
                event.stopPropagation();
                setQuery('');
              }
            }}
          />
          {query && (
            <button
              aria-label="Clear settings search"
              onClick={() => {
                setQuery('');
                search.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <div className="settings-category-list">
          {sections.map((section) => (
            <button
              key={section.id}
              className="settings-category"
              data-break={
                ['privacy', 'shortcuts', 'browser-import'].includes(
                  section.id,
                ) || undefined
              }
              aria-current={
                !term && category === section.id ? 'page' : undefined
              }
              onClick={() => {
                setCategory(section.id);
                setQuery('');
              }}
            >
              <section.icon size={16} aria-hidden="true" />
              <span>{section.label}</span>
            </button>
          ))}
        </div>
      </nav>
      <main ref={content} className="settings-main" aria-label="Preferences">
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {term && (
          <header className="settings-page-heading">
            <h1>Search results</h1>
            <p role="status">
              {visible.length
                ? `Settings matching “${query.trim()}”.`
                : 'No settings found. Try a different word.'}
            </p>
          </header>
        )}
        {visible.map((section) => (
          <section
            key={section.id}
            aria-label={section.label}
            className="settings-section"
          >
            <header className="settings-page-heading">
              {term ? <h2>{section.label}</h2> : <h1>{section.label}</h1>}
              {section.description && <p>{section.description}</p>}
            </header>
            {section.body}
          </section>
        ))}
      </main>
    </div>
  );
}
