import { useEffect, useState } from 'react';
import type { PasswordCommand, PasswordList } from '../shared/passwords';
import { Toggle } from './Preference';

export default function Passwords() {
  const [list, setList] = useState<PasswordList | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (command: PasswordCommand) => {
    setBusy(true);
    setError('');
    try {
      const result = await window.drift.passwords(command);
      setList(result);
      setError(result.verificationError ?? '');
    } catch {
      setError('Saved passwords could not be changed.');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void run({ type: 'list' });
  }, []);
  if (!list) return <p role="status">{error || 'Loading passwords…'}</p>;
  const host = (origin: string) => new URL(origin).host;
  return (
    <div className="settings-card password-list">
      <h2>Autofill</h2>
      {list.windowsHello !== null && (
        <Toggle
          label="Require Windows Hello for autofill"
          hint="Verify each time you fill a password or change this setting."
          disabled={busy}
          checked={list.windowsHello}
          onChange={(enabled) => void run({ type: 'windows-hello', enabled })}
        />
      )}
      <p className="panel-note">
        Select an empty sign-in field to fill a saved password. Private windows
        don’t save or fill passwords.
      </p>
      <h2>Saved passwords</h2>
      {(error || list.error) && (
        <p className="error" role="alert">
          {error || list.error}
        </p>
      )}
      {!list.logins.length && !list.error && !error && (
        <p className="panel-note" role="status">
          No saved passwords yet.
        </p>
      )}
      {list.logins.map((login) => (
        <section
          key={login.id}
          className="preference-row"
          aria-label={`${host(login.origin)} ${login.username}`}
        >
          <span>
            {host(login.origin)}
            <small>{login.username || 'No username'}</small>
          </span>

          <button
            className="text-button"
            disabled={busy}
            onClick={() => void run({ type: 'delete', id: login.id })}
          >
            Delete
          </button>
        </section>
      ))}
      {list.never.length > 0 && <h2>Never saved</h2>}
      {list.never.map((origin) => (
        <section key={origin} className="preference-row" aria-label={origin}>
          <span>{host(origin)}</span>

          <button
            className="text-button"
            disabled={busy}
            onClick={() => void run({ type: 'allow', origin })}
          >
            Allow saving again
          </button>
        </section>
      ))}
    </div>
  );
}
