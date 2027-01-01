import { useEffect, useState } from 'react';
import type { PrivacyCommand, ShieldsState } from '../shared/privacy';
import { Field, Toggle } from './Preference';

const permissions = [
  ['media', 'Camera and microphone'],
  ['geolocation', 'Location'],
  ['notifications', 'Notifications'],
] as const;

export default function Shields() {
  const [state, setState] = useState<ShieldsState | null>(null);
  const [error, setError] = useState('');
  const [updating, setUpdating] = useState(false);
  const refresh = () => window.drift.getShields().then(setState);
  useEffect(() => {
    void refresh().catch(() => setError('Shields could not be loaded.'));
  }, []);
  const update = async (command: PrivacyCommand) => {
    setError('');
    try {
      await window.drift.privacy(command);
      await refresh();
    } catch {
      setError(
        command.type === 'update-filters'
          ? 'Filters could not be updated. Existing rules remain active.'
          : 'The privacy change could not be applied.',
      );
    }
  };
  if (!state) return <p role="status">{error || 'Loading Shields…'}</p>;
  const { httpsOnly, clearOnExit, dns } = state.settings;
  const options = (
    change: Partial<
      Pick<ShieldsState['settings'], 'httpsOnly' | 'clearOnExit' | 'dns'>
    >,
  ) => update({ type: 'options', httpsOnly, clearOnExit, dns, ...change });
  return (
    <div className="settings-card privacy-settings">
      {state.pendingHTTP && (
        <section className="connection-warning">
          <h2>HTTPS connection failed</h2>
          <p>{state.pendingHTTP}</p>
          <p>
            HTTP sends page data without encryption. Continue only if you trust
            this site.
          </p>
          <button
            className="text-button"
            onClick={() => void update({ type: 'allow-http' })}
          >
            Allow HTTP for this site and continue
          </button>
        </section>
      )}

      <h2>Shields</h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {state.site ? (
        <div className="settings-fields">
          <Toggle
            label="Block ads and trackers for this site"
            hint={`${state.site} · ${state.blocked} ${state.blocked === 1 ? 'request' : 'requests'} blocked. Changing this reloads the page.`}
            checked={state.enabled}
            onChange={(enabled) => void update({ type: 'site', enabled })}
          />
        </div>
      ) : (
        <p className="panel-note">
          Drift blocks ads and trackers by default. To change protection or
          permissions for a site, open it before visiting these settings.
        </p>
      )}
      <div className="settings-fields">
        <div className="preference-row">
          <span>
            Filter lists
            <small>
              Last updated{' '}
              {new Date(state.updatedAt).toLocaleDateString(undefined, {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
            </small>
          </span>
          <button
            className="text-button"
            disabled={updating}
            aria-label={
              updating ? 'Updating filters…' : 'Update filters and reload page'
            }
            onClick={() => {
              setUpdating(true);
              void update({ type: 'update-filters' }).finally(() =>
                setUpdating(false),
              );
            }}
          >
            {updating ? 'Updating…' : 'Update filters and reload'}
          </button>
        </div>
      </div>
      {!error && state.filterError && (
        <p className="error" role="alert">
          {state.filterError}
        </p>
      )}
      <details className="panel-note">
        <summary>How Shields protects you</summary>
        <p>
          Drift uses EasyList, EasyPrivacy and uBlock Origin rules to block ads,
          trackers and known fingerprinting scripts. It also standardizes your
          user agent. Sites may still be able to identify your browser.
        </p>
        <p>
          Drift keeps embedded sites’ cookies separate for each site you visit.
          Embedded scripts may still read cookies saved before this protection
          was enabled.
        </p>
      </details>
      <h2>Connections</h2>
      <div className="settings-fields">
        <Toggle
          label="Upgrade HTTP connections to HTTPS"
          checked={httpsOnly}
          onChange={(value) => void options({ httpsOnly: value })}
        />
        <Field label="Secure DNS" hint="Applies to all Drift windows.">
          <select
            aria-label="Secure DNS"
            value={dns}
            onChange={(event) =>
              void options({ dns: event.target.value as typeof dns })
            }
          >
            <option value="system">System resolver</option>
            <option value="cloudflare">Cloudflare</option>
            <option value="quad9">Quad9</option>
          </select>
        </Field>
      </div>
      <h2>Browsing data</h2>
      <div className="settings-fields">
        <Toggle
          label="Clear cookies, cache, and history on exit"
          hint="You may need to sign in again."
          checked={clearOnExit}
          onChange={(value) => void options({ clearOnExit: value })}
        />
        <div className="preference-row">
          <span>
            Private browsing
            <small>Keep this session separate from your regular windows.</small>
          </span>
          <button
            className="text-button"
            onClick={() => void window.drift.action('private-window')}
          >
            Open private window
          </button>
        </div>
      </div>
      {state.origin && (
        <>
          <h2>Site permissions</h2>
          <p className="panel-note">
            Block access for {state.origin}. Turn a switch off to let the site
            ask again.
          </p>
          <div className="settings-fields">
            {permissions.map(([permission, label]) => (
              <Toggle
                key={permission}
                label={`Block ${label.toLowerCase()}`}
                checked={
                  state.settings.deniedPermissions[state.origin]?.includes(
                    permission,
                  ) ?? false
                }
                onChange={(denied) =>
                  void update({ type: 'permission', permission, denied })
                }
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
