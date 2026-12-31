import { app, type BrowserWindow } from 'electron';
import path from 'node:path';
import { createRequire } from 'node:module';

type CaptionDrag = (handle?: Buffer) => boolean;
let captionDrag: CaptionDrag | undefined;

export function mouseDragAvailable() {
  if (process.platform !== 'win32') return false;
  if (!captionDrag) {
    const folder = app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist', 'main')
      : __dirname;
    try {
      captionDrag = createRequire(__filename)(
        path.join(folder, 'drift-move.node'),
      ) as CaptionDrag;
    } catch (error) {
      console.error('Windows caption drag unavailable', error);
      captionDrag = () => false;
    }
  }
  return captionDrag();
}

const ENTER_SIZE_MOVE = 0x0231;
const EXIT_SIZE_MOVE = 0x0232;

// Windows owns capture from here. Electron's pointercancel and blur are
// expected. Only the end of the system move can commit the transfer.
export function moveByCaption(
  win: BrowserWindow,
  done: (cancelled: boolean) => void,
) {
  let finished = false;
  const cleanup = () => {
    clearTimeout(timeout);
    win.removeListener('closed', closed);
    if (!win.isDestroyed()) {
      win.unhookWindowMessage(ENTER_SIZE_MOVE);
      win.unhookWindowMessage(EXIT_SIZE_MOVE);
    }
  };
  const finish = (cancelled: boolean) => {
    if (finished) return;
    finished = true;
    // Let DefWindowProc apply the snap before checking isSnapped.
    setImmediate(() => {
      cleanup();
      done(cancelled || win.isDestroyed());
    });
  };
  const closed = () => finish(true);
  // If Windows rejects the posted command, don't leave a pending transfer.
  const timeout = setTimeout(() => finish(true), 1500);
  win.once('closed', closed);
  win.hookWindowMessage(ENTER_SIZE_MOVE, () => clearTimeout(timeout));
  win.hookWindowMessage(EXIT_SIZE_MOVE, () => finish(mouseDragAvailable()));
  if (!captionDrag?.(win.getNativeWindowHandle())) finish(false);
  return () => {
    finished = true;
    cleanup();
  };
}
