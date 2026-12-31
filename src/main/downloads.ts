import { shell } from 'electron';
import type { Session, DownloadItem, WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { DownloadState, DownloadCommand } from '../shared/power';

import { DownloadHistory } from './download-history';
import type { Settings } from '../shared/settings';
export class Downloads {
  readonly history: DownloadHistory;
  version = 0;
  private disposed = false;
  private emit = () => {
    this.version++;
    this.changed();
  };
  private entries: {
    item: DownloadItem;
    state: DownloadState;
    forget: boolean;
  }[] = [];
  constructor(
    private session: Session,
    private owns: (page: WebContents) => boolean,
    private changed: () => void,
    private onStart: (page: WebContents) => void = () => {},
    private onDone: (page: WebContents, done: DownloadState) => void = () => {},
    retention: Settings['downloadRetention'] = 7,
    privateWindow = false,
  ) {
    this.history = new DownloadHistory(retention, this.emit, privateWindow);
    session.on('will-download', this.started);
  }
  private started = (
    _event: Electron.Event,
    item: DownloadItem,
    page: WebContents,
  ) => {
    if (!page || !this.owns(page)) return;
    const entry = {
      item,
      forget: false,
      state: {
        id: randomUUID(),
        timestamp: Date.now(),
        name: item.getFilename().slice(0, 1024),
        received: 0,
        total: item.getTotalBytes(),
        speed: 0,
        status: 'progressing' as DownloadState['status'],
        paused: false,
        resumable: false,
        done: false,
      },
    };
    this.entries.unshift(entry);
    this.onStart(page);
    const update = () => {
      entry.state.received = item.getReceivedBytes();
      entry.state.total = item.getTotalBytes();
      entry.state.speed = entry.state.done
        ? 0
        : item.getCurrentBytesPerSecond();
      entry.state.paused = item.isPaused();
      entry.state.resumable = item.canResume();
      this.emit();
    };
    item.on('updated', (_event, status) => {
      entry.state.status = status;
      update();
    });
    item.once('done', (_event, status) => {
      entry.state.status = status;
      if (this.disposed) return;
      this.entries = this.entries.filter((e) => e !== entry);
      entry.state.done = true;
      entry.state.timestamp = Date.now();
      entry.state.speed = 0;
      entry.state.paused = false;
      entry.state.resumable = false;
      const file = item.getSavePath();
      // The name chosen in Save As, and the real size when the server sent none.
      if (file) entry.state.name = path.basename(file).slice(0, 1024);
      if (entry.forget || (status === 'completed' && !file)) {
        this.emit();
        return;
      }
      entry.state.received = item.getReceivedBytes();
      if (status === 'completed') entry.state.total = entry.state.received;
      this.history.add({
        state: entry.state,
        path: status === 'completed' ? file : '',
      });
      this.emit();
      if (status === 'completed') this.onDone(page, { ...entry.state });
    });
    this.emit();
  };
  clearOnExit() {
    // A transfer can finish while the last window is clearing site data.
    for (const entry of this.entries) entry.forget = true;
    this.history.remove();
  }
  get finished() {
    return this.history.items.map((e) => ({
      ...e.state,
    }));
  }
  get state() {
    return [...this.entries, ...this.history.items.slice(0, 5)].map((e) => ({
      ...e.state,
    }));
  }
  // The saved file of a finished download, if it is still where it was saved.
  file(id: string) {
    const entry = this.history.items.find((e) => e.state.id === id);
    if (
      entry?.state.status !== 'completed' ||
      !entry.path ||
      !statSync(entry.path, { throwIfNoEntry: false })?.isFile()
    )
      throw new Error('Downloaded file is unavailable');
    return entry.path;
  }
  command(command: DownloadCommand) {
    if (command.type === 'clear-finished') return this.history.remove();
    if (command.type === 'remove') {
      if (!this.history.items.some((e) => e.state.id === command.id))
        throw new Error('Unknown finished download');
      return this.history.remove(command.id);
    }
    if (command.type === 'reveal')
      return shell.showItemInFolder(this.file(command.id));
    const entry = this.entries.find((e) => e.state.id === command.id);
    if (!entry) throw new Error('Unknown download');
    if (command.type === 'pause') entry.item.pause();
    else if (
      command.type === 'resume' &&
      (entry.state.paused || entry.state.resumable)
    )
      entry.item.resume();
    else if (command.type === 'cancel') entry.item.cancel();
    else throw new Error('Cannot resume this download');
    entry.state.paused = !entry.state.done && entry.item.isPaused();
    this.emit();
  }
  dispose() {
    this.disposed = true;
    this.history.dispose();
    this.session.removeListener('will-download', this.started);
    for (const entry of this.entries)
      if (!entry.state.done) entry.item.cancel();
  }
}
