import { dialog, shell, type BrowserWindow } from 'electron';
import path from 'node:path';

// Only the main process resolves saved paths. Never launch on completion.
export async function openDownload(
  win: BrowserWindow,
  file: string,
  openPDF: (file: string) => void,
) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.pdf') return openPDF(file);
  if (
    !/^\.(txt|png|jpe?g|gif|webp|bmp|avif|mp3|wav|flac|m4a|mp4|mkv|webm|mov|zip|docx|xlsx|pptx)$/.test(
      ext,
    )
  ) {
    const name = path
      .basename(file)
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Cancel', 'Open file'],
      defaultId: 0,
      cancelId: 0,
      title: 'Open download',
      message: 'Open “' + name + '”?',
      detail:
        'This file could run software on your device. Only open it if you trust its source.',
    });
    if (response !== 1 || win.isDestroyed()) return;
  }
  if (await shell.openPath(file)) throw new Error('Could not open this file');
}
