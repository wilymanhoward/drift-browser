import { safeStorage } from 'electron';
import { loginOrigin, parseVault, parseStoredVault } from '../shared/passwords';
import type { PasswordList, SavedLogin } from '../shared/passwords';
import Store from './profile-store';

// Windows uses DPAPI-backed keys. macOS uses Keychain. Linux's synchronous
// backend can identify a real keyring; never opt in to the basic fallback.
async function requireStorage() {
  if (process.platform === 'linux') {
    if (
      safeStorage.isEncryptionAvailable() &&
      ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(
        safeStorage.getSelectedStorageBackend(),
      )
    )
      return;
  } else if (
    (process.platform === 'win32' || process.platform === 'darwin') &&
    (await safeStorage.isAsyncEncryptionAvailable())
  )
    return;
  throw new Error('OS encryption unavailable');
}

async function seal(value: unknown) {
  const json = JSON.stringify(value);
  const bytes =
    process.platform === 'linux'
      ? safeStorage.encryptString(json)
      : await safeStorage.encryptStringAsync(json);
  if (!bytes.length) throw new Error('Encryption failed');
  return bytes.toString('base64');
}

async function open(value: unknown) {
  if (typeof value !== 'string' || !value) throw new Error('Invalid vault');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new Error('Invalid vault');
  return process.platform === 'linux'
    ? safeStorage.decryptString(bytes)
    : (await safeStorage.decryptStringAsync(bytes)).result;
}

type Snapshot = {
  logins: SavedLogin[];
  never: string[];
  windowsHello: boolean;
};
type Entry = PasswordList['logins'][number];
const metadata = ({ id, origin, username }: SavedLogin): Entry => ({
  id,
  origin,
  username,
});

// Retain only picker metadata and ciphertext between operations. In particular,
// do not keep a decrypted vault alive while a user decides on a prompt.
export class PasswordVault {
  private readonly store = new Store<{ vault: unknown; never: unknown }>({
    name: 'passwords',
  });
  private encrypted?: string;
  private entries: Entry[] = [];
  private excluded: string[] = [];
  private writes = Promise.resolve();
  private ready = false;
  private requireHello = false;
  get windowsHello() {
    return this.requireHello;
  }

  async load() {
    await requireStorage();
    const encrypted = this.store.get('vault');
    const never = this.store.get('never');
    const { logins, windowsHello } =
      encrypted === undefined
        ? { logins: [], windowsHello: false }
        : parseStoredVault(await open(encrypted));
    // Read the previous plaintext exclusions. Protect them on the next edit,
    // without changing the existing encrypted logins format.
    const excluded: unknown =
      typeof never === 'string'
        ? JSON.parse(await open(never))
        : never === undefined
          ? []
          : never;
    if (
      !Array.isArray(excluded) ||
      !excluded.every((o) => typeof o === 'string' && loginOrigin(o) === o)
    )
      throw new Error('Invalid exclusions');
    this.entries = logins.map(metadata);
    this.requireHello = windowsHello;
    this.excluded = excluded;
    this.encrypted = typeof encrypted === 'string' ? encrypted : undefined;
    this.ready = true;
  }
  get logins(): readonly Entry[] {
    return this.entries;
  }
  get never(): readonly string[] {
    return this.excluded;
  }

  private async read() {
    if (!this.ready) throw new Error('Vault not loaded');
    await requireStorage();
    return this.encrypted === undefined
      ? []
      : parseVault(await open(this.encrypted));
  }

  async selected(entry: Entry) {
    const logins = await this.read();
    if (!this.entries.includes(entry)) return;
    return logins.find(
      (l) =>
        l.id === entry.id &&
        l.origin === entry.origin &&
        l.username === entry.username,
    );
  }
  async samePassword(entry: Entry, password: string) {
    return (await this.selected(entry))?.password === password;
  }

  // Serialize concurrent operations across windows. Publish the new metadata
  // only after the complete encrypted snapshot has been saved atomically.
  update(edit: (state: Snapshot) => void) {
    const task = this.writes.then(async () => {
      const state = {
        logins: await this.read(),
        never: [...this.excluded],
        windowsHello: this.requireHello,
      };
      edit(state);
      // Older versions reject protected vaults instead of silently skipping Hello.
      const vault = await seal(
        state.windowsHello
          ? { windowsHello: true, logins: state.logins }
          : state.logins,
      );
      const never = state.never.length ? await seal(state.never) : [];
      this.store.set({ vault, never });
      this.encrypted = vault;
      this.requireHello = state.windowsHello;
      this.entries = state.logins.map(metadata);
      this.excluded = state.never;
    });
    this.writes = task.catch(() => {});
    return task;
  }
}
