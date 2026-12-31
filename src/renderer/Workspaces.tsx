import { useState } from 'react';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import type { BrowserState } from '../shared/browser';
import type { Workspace, WorkspaceCommand } from '../shared/power';
import './workspaces.css';
import ColorPicker from './ColorPicker';

const colors = [
  '#df713e',
  '#d64d70',
  '#a675df',
  '#007aff',
  '#16a492',
  '#61984a',
  '#d89b26',
];
const blank = { id: '', name: '', icon: '◉', accent: colors[0] };

export default function Workspaces({ state }: { state: BrowserState }) {
  const [draft, setDraft] = useState<Workspace | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');
  const { workspaces, activeWorkspaceId } = state;
  const original = workspaces.find((w) => w.id === draft?.id);
  const fallback = workspaces.find((w) => w.id !== draft?.id);
  function back() {
    setError('');
    if (removing) setRemoving(false);
    else setDraft(null);
  }
  const run = async (command: WorkspaceCommand) => {
    try {
      await window.drift.workspace(command);
      if (command.type === 'select') await window.drift.closeOverlay();
      setError('');
      setRemoving(false);
      setDraft(null);
    } catch {
      setError('Couldn’t update workspaces. Please try again.');
    }
  };
  return (
    <div
      className="workspaces"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && draft) {
          e.preventDefault();
          back();
        }
      }}
    >
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!draft ? (
        <>
          <p>
            Each workspace has its own tabs and essentials. Logins are shared.
          </p>
          <div
            className="space-list"
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
              e.preventDefault();
              const rows = Array.from(
                e.currentTarget.querySelectorAll<HTMLButtonElement>(
                  '.space-switch',
                ),
              );
              const index = rows.findIndex((row) =>
                row.parentElement?.contains(e.target as Node),
              );
              rows[
                (index + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) %
                  rows.length
              ]?.focus();
            }}
          >
            {workspaces.map((space, i) => {
              const current = space.id === activeWorkspaceId;
              const count = state.tabs.filter(
                (tab) => tab.workspaceId === space.id,
              ).length;
              return (
                <div
                  key={space.id}
                  className="space-row"
                  data-current={current}
                >
                  <button
                    className="space-switch"
                    autoFocus={current}
                    aria-pressed={current}
                    onClick={() => void run({ type: 'select', id: space.id })}
                  >
                    <span
                      aria-hidden="true"
                      className="space-icon"
                      style={{ '--tint': space.accent } as React.CSSProperties}
                    >
                      {space.icon}
                    </span>
                    <span className="space-label">
                      <strong>{space.name}</strong>
                      <small>
                        {current && <>Current · </>}
                        {count} {count === 1 ? 'tab' : 'tabs'}
                      </small>
                    </span>
                    <kbd>{state.settings.shortcuts[`workspace-${i + 1}`]}</kbd>
                  </button>
                  <button
                    className="space-edit"
                    aria-label={'Edit ' + space.name}
                    title="Edit workspace"
                    onClick={() => setDraft(space)}
                  >
                    <Pencil size={15} />
                  </button>
                </div>
              );
            })}
          </div>
          {workspaces.length < 9 ? (
            <button className="space-new" onClick={() => setDraft(blank)}>
              <Plus size={17} />
              New workspace
            </button>
          ) : (
            <p>All nine workspaces are in use.</p>
          )}
        </>
      ) : removing && original && fallback ? (
        <>
          <h2>Remove “{original.name}”?</h2>
          <p>
            Its tabs will move to <strong>{fallback.name}</strong>. No tabs will
            close.
          </p>
          <div className="space-actions">
            <button className="text-button" autoFocus onClick={back}>
              Cancel
            </button>
            <button
              className="text-button space-danger"
              onClick={() => void run({ type: 'remove', id: original.id })}
            >
              Remove workspace
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run({
              type: 'save',
              ...(draft.id ? { id: draft.id } : {}),
              name: draft.name.trim(),
              icon: draft.icon.trim(),
              accent: draft.accent,
            });
          }}
        >
          <h2>{draft.id ? 'Edit workspace' : 'New workspace'}</h2>
          <div className="space-fields">
            <label>
              Name
              <input
                autoFocus
                aria-label="Workspace name"
                maxLength={40}
                required
                placeholder="e.g. Research"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Icon or emoji
              <input
                aria-label="Workspace icon"
                maxLength={8}
                required
                value={draft.icon}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setDraft({ ...draft, icon: e.target.value })}
              />
            </label>
          </div>
          <fieldset>
            <legend>Accent color</legend>
            <div className="space-colors">
              {colors.map((color, i) => (
                <button
                  type="button"
                  key={color}
                  aria-label={
                    [
                      'Orange',
                      'Rose',
                      'Purple',
                      'Blue',
                      'Teal',
                      'Green',
                      'Gold',
                    ][i]
                  }
                  aria-pressed={draft.accent === color}
                  style={{ backgroundColor: color }}
                  onClick={() => setDraft({ ...draft, accent: color })}
                >
                  {draft.accent === color && <Check size={16} />}
                </button>
              ))}
              <ColorPicker
                compact
                label="Workspace accent"
                value={draft.accent}
                onChange={(accent) => setDraft({ ...draft, accent })}
              />
            </div>
          </fieldset>
          <div className="space-actions">
            {original && fallback && (
              <button
                className="space-danger"
                type="button"
                aria-label={'Remove ' + original.name}
                onClick={() => setRemoving(true)}
              >
                <Trash2 size={14} />
                Remove
              </button>
            )}
            <button className="text-button" type="button" onClick={back}>
              Cancel
            </button>
            <button
              className="text-button space-save"
              disabled={!draft.name.trim() || !draft.icon.trim()}
            >
              {draft.id ? 'Save workspace' : 'Create workspace'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
