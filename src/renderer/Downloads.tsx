import { useState } from 'react';
import type { BrowserState } from '../shared/browser';
import type { DownloadCommand } from '../shared/power';

import {
  ArrowRight,
  FileText,
  FileImage,
  FileArchive,
  Package,
  FileDown,
  FolderOpen,
  Pause,
  Play,
  X,
  Search,
} from 'lucide-react';
import type { Settings } from '../shared/settings';
import { useDownloads, type DownloadList } from './useDownloads';
import './downloads.css';

export const size = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : bytes < 1024 * 1024 * 1024
        ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
        : `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
const timeLeft = (seconds: number) =>
  seconds < 60
    ? `${Math.max(1, Math.round(seconds))} s left`
    : seconds < 3600
      ? `${Math.round(seconds / 60)} min left`
      : `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min left`;

function dayLabel(timestamp: number) {
  const date = new Date(timestamp),
    today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Today';
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { dateStyle: 'long' });
}
function Transfers({
  items,
  failed,
  full = false,
  filtered = false,
}: DownloadList & { full?: boolean; filtered?: boolean }) {
  const [error, setError] = useState('');
  const run = async (command: DownloadCommand) => {
    try {
      await window.drift.download(command);
      setError('');
    } catch {
      setError(
        'Couldn’t complete that action. Check that the file is still in its original folder.',
      );
    }
  };
  return (
    <div className="transfers">
      {(error || failed) && (
        <p className="error" role="alert">
          {error || 'Downloads could not be loaded.'}
        </p>
      )}
      {!items.length && !failed && (
        <p className="empty-state" role="status">
          {filtered ? 'No matching downloads.' : 'No downloads yet.'}
        </p>
      )}
      {items.map((item, index) => {
        const {
          id,
          name,
          status,
          done,
          received,
          total,
          speed,
          paused,
          timestamp,
        } = item;
        const ready = status === 'completed';
        const Icon = /\.(exe|msi|dmg)$/i.test(name)
          ? Package
          : /\.(png|jpe?g|webp|gif|avif)$/i.test(name)
            ? FileImage
            : /\.(zip|rar|7z|gz)$/i.test(name)
              ? FileArchive
              : /\.(txt|docx?|pdf|xlsx?)$/i.test(name)
                ? FileText
                : FileDown;
        const label = paused
          ? 'Paused'
          : status === 'progressing'
            ? 'Downloading'
            : status[0].toUpperCase() + status.slice(1);
        const resume = paused || status === 'interrupted';
        const group = done ? dayLabel(timestamp) : 'In progress';
        const prev = items[index - 1];
        const action = (
          type: Exclude<DownloadCommand, { type: 'clear-finished' }>['type'],
          title: string,
          Glyph: typeof X,
          disabled = false,
        ) => (
          <button
            type="button"
            className="transfer-action"
            title={title}
            aria-label={title}
            disabled={disabled}
            onClick={() => void run({ type, id })}
          >
            <Glyph size={16} />
          </button>
        );
        return (
          <div key={id}>
            {full &&
              (!prev ||
                group !==
                  (prev.done ? dayLabel(prev.timestamp) : 'In progress')) && (
                <h2>{group}</h2>
              )}
            <section
              className="transfer"
              aria-label={name}
              draggable={ready}
              onDragStart={(e) => {
                if (ready) {
                  e.preventDefault();
                  void run({ id, type: 'drag' });
                }
              }}
            >
              <span className="transfer-icon">
                <Icon size={20} strokeWidth={1.6} />
              </span>
              <div className="transfer-info">
                {ready ? (
                  <button
                    className="transfer-name"
                    title={'Open ' + name}
                    onClick={() => void run({ id, type: 'open' })}
                  >
                    {name}
                  </button>
                ) : (
                  <span className="transfer-name" title={name}>
                    {name}
                  </span>
                )}
                <div role="status">
                  {label} · {size(received)}
                  {!done && total > 0 ? ' of ' + size(total) : ''}
                  {done
                    ? ' · ' +
                      new Date(timestamp).toLocaleTimeString(undefined, {
                        hour: 'numeric',
                        minute: '2-digit',
                      })
                    : !paused && speed > 0
                      ? ' · ' +
                        size(speed) +
                        '/s' +
                        (total > received
                          ? ' · ' + timeLeft((total - received) / speed)
                          : '')
                      : ''}
                </div>
                {!done && (
                  <progress
                    aria-label={'Progress ' + name}
                    value={total > 0 ? received : undefined}
                    max={Math.max(1, total)}
                  />
                )}
              </div>
              {ready && action('reveal', 'Show in folder', FolderOpen)}
              {!done &&
                action(
                  resume ? 'resume' : 'pause',
                  resume ? 'Resume' : 'Pause',
                  resume ? Play : Pause,
                  status === 'interrupted' && !item.resumable,
                )}
              {done
                ? action('remove', 'Remove from list', X)
                : action('cancel', 'Cancel download', X)}
            </section>
          </div>
        );
      })}
    </div>
  );
}
export default function Downloads(props: DownloadList) {
  return (
    <div className="downloads-panel">
      <Transfers {...props} />
      <button
        className="transfer-history"
        onClick={() => void window.drift.action('download-history')}
      >
        View download history <ArrowRight size={15} />
      </button>
    </div>
  );
}
type Retention = Settings['downloadRetention'];
function RetentionControl({
  value,
  save,
}: {
  value: Retention;
  save: (v: Retention) => Promise<boolean>;
}) {
  const preset = ['0', '2', '7', 'month'].includes(String(value))
    ? String(value)
    : 'custom';
  const [choice, setChoice] = useState(preset);
  const [days, setDays] = useState(String(preset === 'custom' ? value : 30));
  const [busy, setBusy] = useState(false);
  const next =
    choice === 'month' ? 'month' : Number(choice === 'custom' ? days : choice);
  const valid =
    choice !== 'custom' ||
    (Number.isInteger(next) && Number(days) >= 1 && Number(days) <= 3650);
  return (
    <div className="settings-card settings-fields">
      <label className="preference-row">
        <span>
          <span className="preference-label">Clear download history after</span>
          <small>
            Applies to finished downloads. Files stay on your device.
          </small>
        </span>
        <select
          aria-label="Clear download history after"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="0">Never</option>
          <option value="2">2 days</option>
          <option value="7">7 days</option>
          <option value="month">1 month</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {choice === 'custom' && (
        <label className="preference-row">
          <span>
            Days to keep<small>Enter 1 to 3,650 days.</small>
          </span>
          <input
            type="number"
            aria-label="Days to keep"
            min={1}
            max={3650}
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
        </label>
      )}
      {(next !== value || !valid) && (
        <div className="preference-row">
          <span>
            {next === 0
              ? 'History will stay until you clear it or use Clear on exit.'
              : 'Entries older than this limit will be cleared when you apply.'}
          </span>
          <button
            className="text-button"
            disabled={!valid || busy}
            onClick={async () => {
              setBusy(true);
              await save(next);
              setBusy(false);
            }}
          >
            Apply
          </button>
        </div>
      )}
    </div>
  );
}
export function DownloadHistory({
  downloads,
  state,
  save,
}: {
  downloads: DownloadList;
  state: BrowserState;
  save: (v: Retention) => Promise<boolean>;
}) {
  const history = useDownloads(state, true);
  const items = [
    ...downloads.items.filter((item) => !item.done),
    ...history.items,
  ];
  const failed = downloads.failed || history.failed;
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(false);
  const term = query.trim().toLowerCase();
  const results = term
    ? items.filter((item) => item.name.toLowerCase().includes(term))
    : items;
  const retention = state.settings.downloadRetention;
  return (
    <div className="history-page">
      {state.privateWindow ? (
        <p className="panel-note">
          Private download history disappears when this private session ends.
        </p>
      ) : (
        <RetentionControl key={retention} value={retention} save={save} />
      )}
      <div className="history-tools">
        <label>
          <Search size={15} />
          <input
            type="search"
            aria-label="Search downloads"
            placeholder="Search downloads"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(50);
              setConfirm(false);
            }}
          />
        </label>
        {items.some((i) => i.done) && (
          <button className="text-button" onClick={() => setConfirm(!confirm)}>
            {confirm ? 'Cancel' : 'Clear history'}
          </button>
        )}
      </div>
      {confirm && (
        <div className="history-tools">
          <span>
            Clear all finished downloads from history? Your files will stay on
            disk.
          </span>
          <button
            className="text-button"
            onClick={async () => {
              try {
                await window.drift.download({ type: 'clear-finished' });
                setConfirm(false);
                setError(false);
              } catch {
                setError(true);
              }
            }}
          >
            Clear all
          </button>
        </div>
      )}
      {error && <p role="alert">Couldn’t clear history.</p>}
      <Transfers
        full
        filtered={!!term}
        items={results.slice(0, limit)}
        failed={failed}
      />
      {results.length > limit && (
        <button className="text-button" onClick={() => setLimit(limit + 50)}>
          Show more
        </button>
      )}
    </div>
  );
}
