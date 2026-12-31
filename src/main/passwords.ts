import { ipcMain } from 'electron';
import type {
  BrowserWindow,
  IpcMainEvent,
  IpcMainInvokeEvent,
  Session,
  WebContents,
} from 'electron';
import { PasswordVault } from './password-vault';
import { verifyHello } from './windows-hello';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { secureLoginOrigin } from '../shared/passwords';
import { PasswordPopup } from './password-popup';
import type { FieldRect } from './password-popup';
import type { PasswordCommand, PasswordList } from '../shared/passwords';

type Context = (
  page: WebContents,
) =>
  | { win: BrowserWindow; theme: () => { css: string; dark: boolean } }
  | undefined;

class Passwords {
  private vault: PasswordVault | null = null;
  private error: string | null = null;
  private loading: Promise<void> | null = null;
  private prompting = new Set<string>();
  private sessions = new Set<Session>();
  private popups = new WeakMap<BrowserWindow, PasswordPopup>();

  load() {
    this.loading ??= this.read();
    return this.loading;
  }
  private async read() {
    try {
      const vault = new PasswordVault();
      await vault.load();
      this.vault = vault;
    } catch {
      // Never log raw decryption or parsing errors. They can include secrets.
      this.error =
        'Saved passwords could not be read on this device, so new passwords will not be saved. The original file is preserved.';
    }
  }
  private list(): PasswordList {
    return {
      windowsHello:
        this.vault && process.platform === 'win32'
          ? this.vault.windowsHello
          : null,
      logins: [...(this.vault?.logins ?? [])].sort((a, b) =>
        a.origin.localeCompare(b.origin),
      ),
      never: [...(this.vault?.never ?? [])].sort(),
      error: this.error,
    };
  }
  async command(command: PasswordCommand, win: BrowserWindow) {
    await this.load();
    if (this.vault && command.type !== 'list') {
      try {
        if (command.type === 'windows-hello') {
          if (command.enabled === this.vault.windowsHello) return this.list();
          const verificationError = await verifyHello(
            win,
            command.enabled ? 'enable' : 'disable',
          );
          if (verificationError !== null)
            return { ...this.list(), verificationError };
        }
        await this.vault.update((state) => {
          if (command.type === 'windows-hello')
            state.windowsHello = command.enabled;
          else if (command.type === 'delete')
            state.logins = state.logins.filter((l) => l.id !== command.id);
          else state.never = state.never.filter((o) => o !== command.origin);
        });
        this.error = null;
      } catch {
        this.error =
          'Saved passwords could not be changed. The original file is preserved.';
      }
    }
    return this.list();
  }

  enable(session: Session, windowFor: Context) {
    if (this.sessions.size === 0) this.listen(windowFor);
    if (this.sessions.has(session)) return;
    this.sessions.add(session);
    session.registerPreloadScript({
      type: 'frame',
      // Keep HTTP for loopback logins. The preload and IPC still check origin.
      matches: ['https://*/*', 'http://*/*'],
      filePath: path.join(__dirname, '../preload/passwords.cjs'),
    });
  }
  // The origin always comes from the frame the main process sees, never from
  // the page, so a site can only read or write its own logins.
  private origin(event: IpcMainEvent | IpcMainInvokeEvent) {
    const frame = event.senderFrame;
    if (
      event.sender.isDestroyed() ||
      !frame ||
      frame.detached ||
      frame !== event.sender.mainFrame ||
      !this.sessions.has(event.sender.session)
    )
      return null;
    return secureLoginOrigin(frame.url);
  }
  private popup(win: BrowserWindow) {
    let popup = this.popups.get(win);
    if (!popup) this.popups.set(win, (popup = new PasswordPopup(win)));
    return popup;
  }
  private listen(windowFor: Context) {
    ipcMain.handle('drift:password-suggest', async (event, field: unknown) => {
      await this.load();
      const origin = this.origin(event);
      const frame = event.senderFrame;
      const vault = this.vault;
      if (!origin || !vault) return null;
      const matches = vault.logins.filter((l) => l.origin === origin);
      const context = windowFor(event.sender);
      const rect = field as Partial<FieldRect> | null;
      if (
        !matches.length ||
        !context ||
        context.win.isDestroyed() ||
        !context.win.isFocused() ||
        !rect ||
        ![rect.left, rect.top, rect.bottom].every(Number.isFinite)
      )
        return null;
      const index = await this.popup(context.win).ask(
        {
          mode: 'fill',
          site: new URL(origin).host,
          usernames: matches.map((l) => l.username),
        },
        event.sender,
        context.theme(),
        rect as FieldRect,
      );
      const entry = index === null ? undefined : matches[index];
      const active = () =>
        !context.win.isDestroyed() &&
        context.win.isFocused() &&
        !event.sender.isDestroyed() &&
        frame === event.senderFrame &&
        this.origin(event) === origin &&
        windowFor(event.sender)?.win === context.win;
      if (!entry || !active()) return null;
      if (vault.windowsHello) {
        let navigated = false;
        const cancel = () => {
          navigated = true;
        };
        event.sender.on('did-start-navigation', cancel);
        try {
          if (
            (await verifyHello(context.win, 'fill')) !== null ||
            navigated ||
            !active()
          )
            return null;
        } finally {
          event.sender.off('did-start-navigation', cancel);
        }
      }
      const login = await vault.selected(entry).catch(() => null);
      if (!login || !active() || !vault.logins.includes(entry)) return null;
      event.sender.focus();
      return { username: login.username, password: login.password };
    });
    ipcMain.on(
      'drift:password-submit',
      (event, username: unknown, password: unknown) => {
        void (async () => {
          await this.load();
          const origin = this.origin(event);
          const vault = this.vault;
          if (
            !vault ||
            !origin ||
            typeof username !== 'string' ||
            typeof password !== 'string' ||
            !password ||
            username.length > 1024 ||
            password.length > 1024 ||
            origin.length > 2048 ||
            vault.never.includes(origin)
          )
            return;
          const key = `${origin}\n${username}`;
          if (this.prompting.has(key)) return;
          this.prompting.add(key);
          try {
            const existing = vault.logins.find(
              (l) => l.origin === origin && l.username === username,
            );
            if (existing && (await vault.samePassword(existing, password)))
              return;
            if (event.sender.isDestroyed()) return;
            const context = windowFor(event.sender);
            const response = context
              ? await this.popup(context.win).ask(
                  {
                    mode: 'save',
                    site: new URL(origin).host,
                    username,
                    update: Boolean(existing),
                  },
                  event.sender,
                  context.theme(),
                )
              : null;
            if (response !== 0 && response !== 2) return;
            await vault.update(({ logins, never }) => {
              if (never.includes(origin)) return;
              if (response === 2) {
                never.push(origin);
                return;
              }
              const current = logins.find(
                (l) => l.origin === origin && l.username === username,
              );
              if (current) current.password = password;
              else
                logins.push({ id: randomUUID(), origin, username, password });
            });
            this.error = null;
          } finally {
            this.prompting.delete(key);
          }
        })().catch(() => {
          this.error = 'The password could not be saved on this device.';
        });
      },
    );
  }
}
export const passwords = new Passwords();
