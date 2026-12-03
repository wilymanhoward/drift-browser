import { app, crashReporter } from 'electron';
import { appendFileSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

// drift.log in the profile folder records why Drift quit or crashed, so a
// sudden close can be traced afterwards. Nothing leaves the computer.
const LIMIT = 512 * 1024;
let file = '';

export function logExit(message: string) {
  try {
    file ||= path.join(app.getPath('userData'), 'drift.log');
    try {
      if (statSync(file).size > LIMIT) renameSync(file, `${file}.old`);
    } catch {
      /* No log yet. */
    }
    // Synchronous, so the line is written even if the process ends next.
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`);
  } catch {
    /* Logging never gets in the way of quitting. */
  }
}

// Call before the app is ready, so crashes from the start are caught.
export function startExitLog() {
  // Native crashes leave a dump in the profile's Crashpad folder.
  crashReporter.start({ uploadToServer: false });
  // A monitor only watches: Electron's own error handling is unchanged.
  process.on('uncaughtExceptionMonitor', (error, origin) =>
    logExit(`main process error (${origin}): ${error?.stack ?? error}`),
  );
  app.on('render-process-gone', (_event, contents, details) =>
    logExit(
      `page process gone: ${details.reason} (exit ${details.exitCode}) ${contents.getURL().slice(0, 200)}`,
    ),
  );
  app.on('child-process-gone', (_event, details) =>
    logExit(
      `${details.type} process gone: ${details.reason} (exit ${details.exitCode})`,
    ),
  );
  app.on('window-all-closed', () => logExit('every window closed'));
  app.on('before-quit', () => logExit('quitting'));
  app.on('quit', (_event, code) => logExit(`quit with exit code ${code}`));
  app.whenReady().then(() => logExit(`started ${app.getVersion()}`));
}
