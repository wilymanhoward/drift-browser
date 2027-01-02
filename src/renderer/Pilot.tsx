import { useEffect, useRef, useState } from 'react';
import type { PilotCommand, PilotStatus } from '../shared/browser';

export default function Pilot() {
  const [status, setStatus] = useState<PilotStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);

  async function run(command: PilotCommand) {
    const id = ++request.current;
    if (command !== 'status') setBusy(true);
    try {
      const next = await window.drift.pilot(command);
      // A status check may have crossed a stop request.
      if (id !== request.current) return;
      if (!next.running || command === 'copy') setCopied(next.running);
      setStatus(next);
      if (command !== 'status' || !next.running) setError('');
    } catch {
      if (id !== request.current) return;
      setCopied(false);
      setError(
        command === 'copy'
          ? 'Could not copy the configuration. Try again.'
          : 'Could not confirm the session status. Close this window to end any active session.',
      );
      if (command !== 'copy') setStatus(null);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }

  useEffect(() => {
    void run('status');
  }, []);
  // Reflect expiry or a keyboard stop only while this panel is visible.
  useEffect(() => {
    if (!status?.running || busy) return;
    const id = request.current;
    const timer = setTimeout(() => {
      if (id === request.current) void run('status');
    }, 2000);
    return () => clearTimeout(timer);
  }, [status, busy]);

  const active = status?.running;
  return (
    <>
      <div className="settings-card settings-fields">
        <div className="preference-row">
          <span>
            <span className="preference-label" role="status">
              {!status
                ? error
                  ? 'Session status unknown'
                  : 'Checking session…'
                : active
                  ? 'Session active'
                  : 'Session off'}
            </span>
            <small>
              {active && status?.expiresAt
                ? `Ends at ${new Date(status.expiresAt).toLocaleTimeString([], {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}. Press Ctrl+Alt+Esc in this window to stop early.`
                : 'Connect an AI agent to this window for 30 minutes using a local MCP server.'}
            </small>
          </span>
          <button
            className="text-button"
            disabled={busy || (!status && !error)}
            onClick={() =>
              void run(!status ? 'status' : active ? 'stop' : 'start')
            }
          >
            {!status && error
              ? 'Check again'
              : active
                ? 'Stop session'
                : 'Start session'}
          </button>
        </div>
        {active && (
          <div className="preference-row">
            <span>
              <span className="preference-label">MCP configuration</span>
              <small>
                Paste the JSON into a trusted MCP client’s settings within 60
                seconds. It contains a secret key that may stay in your
                clipboard history. Keep it out of chats and shared files.
              </small>
              {copied && (
                <small role="status">
                  Configuration copied. After setup, switch to the page you want
                  to share.
                </small>
              )}
            </span>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => void run('copy')}
            >
              Copy config
            </button>
          </div>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <h2>Permissions</h2>
      <p className="panel-note">
        Drift asks each time an agent wants to read text from the active page,
        scroll it, or open a new HTTPS tab. Check the site before approving.
        Your agent may send page text to its AI provider.
      </p>
    </>
  );
}
