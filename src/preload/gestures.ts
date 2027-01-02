import { ipcRenderer } from 'electron';
import { installHistorySwipe } from './history-swipe';

if (process.isMainFrame && ['http:', 'https:'].includes(location.protocol)) {
  installHistorySwipe((direction) =>
    ipcRenderer.send('drift:history-swipe', direction),
  );

  // Precision scrolling may not produce Chromium wheel ticks. Listen only
  // while Control is physically held. Pinches also set WheelEvent.ctrlKey,
  // but don't press Control and should stay on Chromium's visual zoom path.
  let distance = 0;
  let last = 0;
  let listening = false;
  const wheel = (event: WheelEvent) => {
    if (
      !event.isTrusted ||
      !event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      event.defaultPrevented ||
      !event.cancelable ||
      !event.deltaY ||
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
    )
      return;
    // Consuming the event also suppresses Electron's native zoom-changed.
    event.preventDefault();
    if (!event.defaultPrevented) return;
    if (event.timeStamp - last > 200 || distance * event.deltaY < 0)
      distance = 0;
    last = event.timeStamp;
    distance += event.deltaY;
    if (event.deltaMode === 0 && Math.abs(distance) < 60) return;
    ipcRenderer.send('drift:control-wheel', distance < 0 ? 'in' : 'out');
    distance = 0;
  };
  const release = () => {
    if (!listening) return;
    listening = false;
    distance = 0;
    window.removeEventListener('wheel', wheel);
  };
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.isTrusted && event.key === 'Control' && !event.repeat) {
        listening = true;
        window.addEventListener('wheel', wheel, { passive: false });
      }
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (event) => {
      if (listening && event.isTrusted && !event.ctrlKey) release();
    },
    true,
  );
  window.addEventListener('blur', release);
  window.addEventListener('pagehide', release);
}
