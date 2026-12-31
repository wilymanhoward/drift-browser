import { app } from 'electron';
import type { BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const run = promisify(execFile);
let pending = false;
type Operation = 'enable' | 'disable' | 'fill';

// Each invocation represents exactly one user action, never a reusable grant.
export async function verifyHello(
  win: BrowserWindow,
  operation: Operation,
): Promise<string | null> {
  if (process.platform !== 'win32')
    return 'Windows Hello is unavailable on this device.';
  if (pending) return 'Finish the current Windows Hello request first.';
  if (win.isDestroyed() || !win.isFocused())
    return 'Return to Drift and try again.';
  const controller = new AbortController();
  const abort = () => controller.abort();
  pending = true;
  win.once('closed', abort);
  try {
    const handle = win.getNativeWindowHandle();
    const owner =
      handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
    const folder = app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist', 'main')
      : __dirname;
    const { stdout } = await run(
      path.join(folder, 'drift-hello.exe'),
      [owner.toString(), operation],
      {
        windowsHide: true,
        timeout: 120000,
        maxBuffer: 256,
        signal: controller.signal,
        encoding: 'utf8',
      },
    );
    switch (stdout.trim()) {
      case 'verified':
        if (!win.isDestroyed() && win.isFocused()) return null;
        return 'Return to Drift and try again.';
      case 'setup':
        return 'Set up Windows Hello in Windows Settings → Accounts → Sign-in options.';
      case 'cancelled':
        return 'Verification canceled. Nothing changed.';
    }
  } catch {
    // Closing the window, a timeout or a missing helper all deny access.
  } finally {
    win.off('closed', abort);
    pending = false;
  }
  return 'Windows Hello could not verify you. Check your sign-in options and try again.';
}
