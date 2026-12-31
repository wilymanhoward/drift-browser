import { useEffect, useState } from 'react';
import type { BrowserState } from '../shared/browser';
import type { DownloadState } from '../shared/power';

export interface DownloadList {
  items: DownloadState[];
  failed: boolean;
}

// Reuse the shell's state subscription. Both the toolbar and the panel use
// this result, so opening Downloads does not double the IPC traffic.
export function useDownloads(
  state: BrowserState | null,
  full = false,
): DownloadList {
  const [items, setItems] = useState<DownloadState[]>([]);
  const [failed, setFailed] = useState(false);
  const version = full ? state?.downloadHistoryVersion : state?.downloadVersion;
  useEffect(() => {
    if (version === undefined) return;
    let live = true;
    void (full ? window.drift.downloadHistory() : window.drift.getDownloads())
      .then((next) => {
        if (!live) return;
        // Empty lists are the common case. Avoid rendering all tabs a
        // second time just because IPC returned a fresh empty array.
        setItems((current) =>
          !current.length && !next.length ? current : next,
        );
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [version, full]);
  return { items, failed };
}
