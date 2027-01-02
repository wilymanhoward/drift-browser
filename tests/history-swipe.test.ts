import { afterEach, expect, it, vi } from 'vitest';
import { installHistorySwipe } from '../src/preload/history-swipe';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fixture() {
  vi.useFakeTimers();
  class Box {
    clientWidth = 500;
    scrollWidth = 500;
    overflowX = 'visible';
    overscrollBehaviorX = 'auto';
  }
  const root = new Box();
  const child = new Box();
  const listeners: Record<string, (event: Partial<WheelEvent>) => void> = {};
  const visualViewport = { scale: 1 };
  vi.stubGlobal('Element', Box);
  vi.stubGlobal('getComputedStyle', (box: Box) => box);
  vi.stubGlobal('document', { scrollingElement: root });
  vi.stubGlobal('window', {
    visualViewport,
    setTimeout,
    clearTimeout,
    addEventListener(type: string, listener: (typeof listeners)[string]) {
      listeners[type] = listener;
    },
  });
  const navigate = vi.fn();
  installHistorySwipe(navigate);
  function stroke(
    deltaX: number,
    overrides: Partial<WheelEvent> = {},
    count = 4,
  ) {
    const event = {
      isTrusted: true,
      deltaMode: 0,
      deltaX,
      deltaY: 0,
      defaultPrevented: false,
      composedPath: () => [child, root] as unknown as EventTarget[],
      ...overrides,
    };
    for (let i = 0; i < count; i++) {
      vi.advanceTimersByTime(15);
      listeners.wheel({ ...event, timeStamp: Date.now() });
    }
  }
  return { stroke, navigate, root, child, visualViewport, listeners };
}

it('commits once after momentum and recognizes the opposite swipe after idle', () => {
  const { stroke, navigate } = fixture();
  stroke(-68);
  stroke(-3, {}, 20);
  stroke(0, { deltaY: 1 }, 2);
  stroke(1, { deltaY: 1 }, 1);
  expect(navigate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(300);
  stroke(72);
  vi.advanceTimersByTime(300);
  expect(navigate.mock.calls).toEqual([['back'], ['forward']]);
});

it('ignores isolated ticks, vertical scrolling, zoom, modifiers and page handlers', () => {
  const { stroke, navigate } = fixture();
  stroke(200, {}, 1);
  vi.advanceTimersByTime(300);
  for (const options of [
    { deltaY: 90 },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
    { metaKey: true },
    { isTrusted: false },
    { deltaMode: 1 },
    { defaultPrevented: true },
  ]) {
    stroke(70, options);
    vi.advanceTimersByTime(300);
  }
  expect(navigate).not.toHaveBeenCalled();
});

it('leaves carousels, wide documents and magnified viewports in control', () => {
  const { stroke, navigate, child, root, visualViewport } = fixture();
  child.overflowX = 'auto';
  child.scrollWidth = 800;
  stroke(65);
  vi.advanceTimersByTime(300);
  child.scrollWidth = 500;
  root.scrollWidth = 800;
  stroke(65);
  vi.advanceTimersByTime(300);
  root.scrollWidth = 500;
  root.overscrollBehaviorX = 'contain';
  stroke(65);
  vi.advanceTimersByTime(300);
  root.overscrollBehaviorX = 'auto';
  visualViewport.scale = 2;
  stroke(65);
  vi.advanceTimersByTime(300);
  expect(navigate).not.toHaveBeenCalled();
});

it('cancels on reversal, blur and navigation', () => {
  const { stroke, navigate, listeners } = fixture();
  stroke(64);
  stroke(-64);
  vi.advanceTimersByTime(300);
  for (const name of ['blur', 'pagehide']) {
    stroke(64);
    listeners[name]({});
    vi.advanceTimersByTime(300);
  }
  expect(navigate).not.toHaveBeenCalled();
});
