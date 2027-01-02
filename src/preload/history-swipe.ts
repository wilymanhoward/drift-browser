// Electron disables Chromium's history overscroll delegate. Observe horizontal
// input passively so scrolling, zoom and site-specific gestures retain priority.
function pageOwnsPan(event: WheelEvent) {
  if ((window.visualViewport?.scale ?? 1) > 1 || document.fullscreenElement)
    return true;
  for (const node of event.composedPath()) {
    if (!(node instanceof Element)) continue;
    const style = getComputedStyle(node);
    const root = node === document.scrollingElement;
    if (root || /^(auto|scroll|overlay)$/.test(style.overflowX)) {
      if (
        style.overscrollBehaviorX !== 'auto' ||
        node.scrollWidth > node.clientWidth + 1
      )
        return true;
    }
  }
  return false;
}

export function installHistorySwipe(
  navigate: (direction: 'back' | 'forward') => void,
) {
  let last = -Infinity;
  let distance = 0;
  let vertical = 0;
  let samples = 0;
  let blocked = false;
  let previous: WheelEvent | undefined;
  let timer: number | undefined;
  const cancel = () => {
    blocked = true;
    previous = undefined;
    window.clearTimeout(timer);
    timer = undefined;
  };
  const finish = () => {
    // A listener registered later on window may have claimed the last event.
    const send =
      samples >= 3 &&
      Math.abs(distance) >= Math.max(160, vertical * 2) &&
      !previous?.defaultPrevented;
    cancel();
    if (send && !document.hidden) navigate(distance < 0 ? 'back' : 'forward');
  };
  window.addEventListener(
    'wheel',
    (event) => {
      if (!event.isTrusted || (!event.deltaX && !event.deltaY)) return;
      const idle = event.timeStamp - last;
      last = event.timeStamp;
      if (idle > 240) {
        cancel();
        distance = vertical = samples = 0;
        blocked = false;
      }
      if (blocked) return;
      const { deltaX, deltaY } = event;
      if (
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.metaKey ||
        event.deltaMode !== 0 ||
        event.defaultPrevented ||
        previous?.defaultPrevented ||
        (!samples && Math.abs(deltaX) < 2 * Math.abs(deltaY)) ||
        (distance * deltaX < 0 && Math.abs(deltaX) > 4) ||
        (!samples && pageOwnsPan(event))
      )
        return cancel();
      previous = event;
      distance += deltaX;
      vertical += Math.abs(deltaY);
      // Small off-axis deltas during deceleration are normal on touchpads.
      if (deltaX) samples++;
      // Require a sustained stroke. Wait for its momentum to stop before
      // navigating so the next document never sees the tail of this gesture.
      window.clearTimeout(timer);
      timer = window.setTimeout(finish, 140);
    },
    { passive: true },
  );
  window.addEventListener('blur', cancel);
  window.addEventListener('pagehide', cancel);
}
