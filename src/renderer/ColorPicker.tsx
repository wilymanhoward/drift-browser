import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Palette, Pipette, RotateCcw } from 'lucide-react';
import { colorHex, parseColor } from './color';
import type { Color } from './color';
import './color-picker.css';

interface Props {
  value: string;
  label: string;
  compact?: boolean;
  onChange: (hex: string) => void;
}

const swatches = [
  ['Ink', '#27272a'],
  ['Stone', '#9a9691'],
  ['Terracotta', '#b65229'],
  ['Honey', '#dca35c'],
  ['Sage', '#619782'],
  ['Ocean', '#3983cd'],
  ['Iris', '#8466ce'],
  ['Rose', '#d56487'],
];
type EyeDropperConstructor = new () => {
  open(): Promise<{ sRGBHex: string }>;
};
const clamp = (n: number) => Math.max(0, Math.min(1, n));

export default function ColorPicker({
  value,
  label,
  compact,
  onChange,
}: Props) {
  const id = useId();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  // A modal dialog makes everything outside it inert. Keep the popover
  // inside that dialog, but outside the field's label or workspace form.
  return (
    <>
      <button
        ref={setTrigger}
        type="button"
        className="color-trigger"
        data-compact={compact || undefined}
        style={compact ? { boxShadow: 'inset 0 0 0 2px ' + value } : undefined}
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-label={label}
        title={label + ' · ' + value.toUpperCase()}
      >
        {compact ? (
          <Palette size={16} />
        ) : (
          <>
            <span className="color-chip" style={{ background: value }} />
            {value.toUpperCase()}
            <ChevronDown size={14} />
          </>
        )}
      </button>
      {trigger &&
        createPortal(
          <div
            id={id}
            popover="auto"
            className="color-picker"
            role="dialog"
            aria-label={label + ' picker'}
            onToggle={(e) => setOpen(e.currentTarget.matches(':popover-open'))}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                e.preventDefault();
                e.currentTarget.hidePopover();
                trigger.focus();
              }
            }}
          >
            {open && (
              <Editor
                label={label}
                trigger={trigger}
                value={value}
                onChange={onChange}
              />
            )}
          </div>,
          trigger.closest('dialog') ?? document.body,
        )}
    </>
  );
}

function Editor({
  value,
  label,
  trigger,
  onChange,
}: Props & { trigger: HTMLButtonElement }) {
  const content = useRef<HTMLDivElement>(null);
  const hexInput = useRef<HTMLInputElement>(null);
  const [color, setColor] = useState(() => parseColor(value)!);
  const [text, setText] = useState(value.toUpperCase());
  const EyeDropper = (window as Window & { EyeDropper?: EyeDropperConstructor })
    .EyeDropper;
  const [samplingError, setSamplingError] = useState(false);
  const valid = !!parseColor(text);
  const hex = colorHex(color);
  const set = (next: Color) => {
    setColor(next);
    setText(colorHex(next).toUpperCase());
  };
  const close = () => {
    content.current!.parentElement!.hidePopover();
    trigger.focus({ preventScroll: true });
  };
  const apply = () => {
    if (!valid) return;
    close();
    if (hex !== value.toLowerCase()) onChange(hex);
  };
  useLayoutEffect(() => {
    const panel = content.current!.parentElement!;
    function place() {
      const rect = trigger.getBoundingClientRect();
      const gap = 8;
      const top = rect.bottom + gap;
      const above = rect.top - panel.offsetHeight - gap;
      const y =
        top + panel.offsetHeight > innerHeight - gap &&
        rect.top > innerHeight - rect.bottom
          ? above
          : top;
      panel.style.top =
        Math.max(gap, Math.min(y, innerHeight - panel.offsetHeight - gap)) +
        'px';
      panel.style.left =
        Math.max(
          gap,
          Math.min(
            rect.right - panel.offsetWidth,
            innerWidth - panel.offsetWidth - gap,
          ),
        ) + 'px';
    }
    place();
    hexInput.current?.focus({ preventScroll: true });
    hexInput.current?.select();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [trigger]);

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    set({
      ...color,
      saturation: clamp((event.clientX - rect.left) / rect.width),
      brightness: clamp(1 - (event.clientY - rect.top) / rect.height),
    });
  };
  const adjust = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.01;
    const { saturation: s, brightness: b } = color;
    switch (event.key) {
      case 'ArrowLeft':
        set({ ...color, saturation: clamp(s - step) });
        break;
      case 'ArrowRight':
        set({ ...color, saturation: clamp(s + step) });
        break;
      case 'ArrowUp':
        set({ ...color, brightness: clamp(b + step) });
        break;
      case 'ArrowDown':
        set({ ...color, brightness: clamp(b - step) });
        break;
      case 'Home':
        set({ ...color, saturation: 0 });
        break;
      case 'End':
        set({ ...color, saturation: 1 });
        break;
      default:
        return;
    }
    event.preventDefault();
  };
  const saturation = Math.round(color.saturation * 100);
  const brightness = Math.round(color.brightness * 100);
  return (
    <div className="color-editor" ref={content}>
      <div className="color-heading">
        <strong>{label}</strong>
        {EyeDropper && (
          <button
            type="button"
            title="Pick a color from the screen"
            aria-label="Pick a color from the screen"
            onClick={async () => {
              setSamplingError(false);
              try {
                const sample = await new EyeDropper().open();
                const next = parseColor(sample.sRGBHex);
                if (next) set(next);
              } catch (error) {
                if (!(
                  error instanceof DOMException && error.name === 'AbortError'
                ))
                  setSamplingError(true);
              }
            }}
          >
            <Pipette size={14} />
          </button>
        )}
        <button
          type="button"
          title="Reset to current color"
          aria-label="Reset to current color"
          onClick={() => set(parseColor(value)!)}
        >
          <RotateCcw size={14} />
        </button>
      </div>
      {samplingError && (
        <small role="alert">
          Screen sampling is unavailable. Choose a color below.
        </small>
      )}
      <div
        className="color-plane"
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-description="Left and right change saturation. Up and down change brightness. Hold Shift for larger steps."
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={saturation}
        aria-valuetext={
          saturation + '% saturation, ' + brightness + '% brightness'
        }
        style={{ backgroundColor: 'hsl(' + color.hue + ' 100% 50%)' }}
        onKeyDown={adjust}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          point(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e);
        }}
      >
        <span
          style={{
            left: color.saturation * 100 + '%',
            top: (1 - color.brightness) * 100 + '%',
            backgroundColor: hex,
          }}
        />
      </div>
      <input
        className="color-hue"
        aria-label="Hue"
        type="range"
        min={0}
        max={360}
        step={1}
        value={Math.round(color.hue)}
        onChange={(e) => set({ ...color, hue: e.target.valueAsNumber })}
      />
      <div className="color-swatches">
        {swatches.map(([name, choice]) => (
          <button
            key={choice}
            aria-label={name}
            title={name}
            type="button"
            aria-pressed={hex === choice}
            style={{ backgroundColor: choice }}
            onClick={() => set(parseColor(choice)!)}
          />
        ))}
      </div>
      <div className="color-code">
        <span
          className="color-chip"
          aria-hidden="true"
          style={{ background: hex }}
        />
        <input
          ref={hexInput}
          aria-label="Hex color"
          spellCheck={false}
          autoComplete="off"
          maxLength={8}
          value={text}
          aria-invalid={!valid}
          onChange={(e) => {
            const input = e.target.value;
            setText(input);
            const next = parseColor(input, color.hue);
            if (next) setColor(next);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              apply();
            }
          }}
        />
        <small>{valid ? 'HEX' : 'Use #RRGGBB'}</small>
      </div>
      <div className="color-actions">
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button type="button" disabled={!valid} onClick={apply}>
          Apply
        </button>
      </div>
    </div>
  );
}
