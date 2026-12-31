import { useEffect, useRef, useState } from 'react';
import { ChevronUp, ChevronDown, Search, X } from 'lucide-react';
import type { BrowserState } from '../shared/browser';
export default function FindBar({ state }: { state: BrowserState }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    input.current?.focus();
    return window.drift.onFindFocus(() => {
      input.current?.focus();
      input.current?.select();
    });
  }, []);
  const run = (command: Parameters<typeof window.drift.find>[0]) => {
    void window.drift
      .find(command)
      .catch(() => setError('Find could not be completed.'));
  };
  const side = state.compact
    ? 6
    : state.sidebar.expanded
      ? state.sidebar.width
      : state.settings.collapsedWidth;
  return (
    <form
      className="find-bar"
      aria-label="Find in page"
      style={{
        left: state.sidebarPosition === 'left' ? side : 0,
        right: state.sidebarPosition === 'right' ? side : 0,
      }}
      onSubmit={(e) => {
        e.preventDefault();
        run({ type: 'next', forward: true });
      }}
    >
      <Search size={15} aria-hidden="true" />
      <input
        ref={input}
        id="find-query"
        aria-label="Find text"
        placeholder="Find in page"
        maxLength={1024}
        value={state.find!.query}
        autoComplete="off"
        onChange={(e) => run({ type: 'query', query: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            run({ type: 'close' });
          } else if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            run({ type: 'next', forward: false });
          }
        }}
      />
      <span role="status" aria-live="polite">
        {error || `${state.find!.active} of ${state.find!.matches}`}
      </span>
      <button
        type="button"
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        disabled={!state.find!.matches}
        onClick={() => run({ type: 'next', forward: false })}
      >
        <ChevronUp size={16} />
      </button>
      <button
        type="submit"
        aria-label="Next match"
        title="Next match (Enter)"
        disabled={!state.find!.matches}
      >
        <ChevronDown size={16} />
      </button>
      <button
        type="button"
        aria-label="Close find"
        title="Close find (Esc)"
        onClick={() => run({ type: 'close' })}
      >
        <X size={16} />
      </button>
    </form>
  );
}
