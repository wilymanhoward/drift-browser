import { useEffect, useState } from 'react';
import type { PasswordCommand, PasswordList } from '../shared/passwords';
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
    <div className="download-list password-list">
      {list.windowsHello !== null && (
        <label className="toggle-preference">
          <input
            type="checkbox"
            aria-label="Require Windows Hello for autofill"
            disabled={busy}
            checked={list.windowsHello}
            onChange={(e) =>
              void run({ type: 'windows-hello', enabled: e.target.checked })
            }
          />
          <span>
            Require Windows Hello for autofill
            <small>
              Verify each time you fill a password or change this setting.
            </small>
          </span>
        </label>
      )}
      <p className="panel-note">
        Drift offers to save passwords when you sign in. Click an empty sign-in
        field to fill it. Private windows don’t save or fill passwords.
      </p>
      {(error || list.error) && (
        <p className="error" role="alert">
          {error || list.error}
        </p>
      )}
      {!list.logins.length && !list.error && !error && (
        <p className="empty-state" role="status">
          No saved passwords yet.
        </p>
      )}
      {list.logins.map((login) => (
        <section
          key={login.id}
          className="download-row"
          aria-label={`${host(login.origin)} ${login.username}`}
        >
          <div>
            <h2>{host(login.origin)}</h2>
            <p>{login.username || 'No username'}</p>
          </div>
          <div className="dialog-actions">
            <button
              className="text-button"
              onClick={() => void run({ type: 'delete', id: login.id })}
            >
              Delete
            </button>
          </div>
        </section>
      ))}
      {list.never.length > 0 && <h2>Never saved</h2>}
      {list.never.map((origin) => (
        <section key={origin} className="download-row" aria-label={origin}>
          <h2>{host(origin)}</h2>
          <div className="dialog-actions">
            <button
              className="text-button"
              onClick={() => void run({ type: 'allow', origin })}
            >
              Allow saving again
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}
