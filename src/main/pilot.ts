import { clipboard, type BrowserWindow, type WebContents } from 'electron';
import { pilotTools, runPilotTool } from './pilot-tools';
import { startPilotTransport } from './pilot-transport';
import type { PilotStatus } from '../shared/browser';

const lifetime = 30 * 60_000;

export function createPilot(
  win: BrowserWindow,
  active: () => WebContents,
  open: (url: string) => void,
  onStop: () => void,
) {
  const controller = new AbortController();
  const expiresAt = Date.now() + lifetime;
  const expiry = setTimeout(stop, lifetime);
  let server: Awaited<ReturnType<typeof startPilotTransport>> | undefined;
  let copied: string | undefined;
  let cleanup: NodeJS.Timeout | undefined;

  async function clearCopy() {
    clearTimeout(cleanup);
    try {
      if (copied && (await clipboard.readText()) === copied) clipboard.clear();
    } catch {
      // Clipboard contention must never prevent revocation.
    }
    copied = undefined;
  }

  function stop() {
    if (controller.signal.aborted) return;
    controller.abort();
    clearTimeout(expiry);
    server?.stop();
    server = undefined;
    void clearCopy();
    onStop();
  }

  function live() {
    return (
      !controller.signal.aborted && !win.isDestroyed() && Date.now() < expiresAt
    );
  }

  return {
    async start() {
      try {
        const transport = await startPilotTransport(
          pilotTools,
          (name, args, request) => {
            const signal = AbortSignal.any([controller.signal, request]);
            const isLive = () => !!server && live() && !signal.aborted;
            if (!isLive()) throw new Error('Session ended.');
            return runPilotTool(
              { win, active, open, isLive, signal, stop },
              name,
              args,
            );
          },
        );
        if (!live()) {
          transport.stop();
          stop();
          return;
        }
        server = transport;
      } catch {
        stop();
        throw new Error('Could not start Drift Pilot.');
      }
    },
    stop,
    status(): PilotStatus {
      if (!live()) stop();
      return {
        running: !!server,
        url: server?.url ?? null,
        expiresAt: server ? expiresAt : null,
      };
    },
    async copy() {
      if (!server || !live()) throw new Error('Session expired.');
      const config = JSON.stringify(
        {
          mcpServers: {
            'drift-pilot': {
              type: 'http',
              url: server.url,
              headers: { Authorization: 'Bearer ' + server.token },
            },
          },
        },
        null,
        2,
      );
      await clipboard.writeText(config);
      copied = config;
      clearTimeout(cleanup);
      if (!live()) return clearCopy();
      cleanup = setTimeout(clearCopy, 60_000);
    },
  };
}
