import { beforeEach, expect, it, vi } from 'vitest';
import { PasswordVault } from '../src/main/password-vault';

const fake = vi.hoisted(() => ({
  file: {} as Record<string, unknown>,
  protected: new Map<string, string>(),
  available: true,
  backend: 'gnome_libsecret',
  writeFails: false,
  seal(value: string) {
    const label = 'sealed-' + this.protected.size;
    this.protected.set(label, value);
    return Buffer.from(label);
  },
  open(bytes: Buffer) {
    const value = this.protected.get(bytes.toString());
    if (!value) throw new Error('Unavailable');
    return value;
  },
}));
vi.mock('../src/main/profile-store', () => ({
  default: class {
    get(key: string) {
      return fake.file[key];
    }
    set(patch: Record<string, unknown>) {
      if (fake.writeFails) throw new Error('Write failed');
      Object.assign(fake.file, patch);
    }
  },
}));
vi.mock('electron', () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => fake.available,
    isEncryptionAvailable: () => fake.available,
    getSelectedStorageBackend: () => fake.backend,
    encryptString: (value: string) => fake.seal(value),
    encryptStringAsync: async (value: string) => fake.seal(value),
    decryptString: (bytes: Buffer) => fake.open(bytes),
    decryptStringAsync: async (bytes: Buffer) => ({ result: fake.open(bytes) }),
  },
}));

const login = {
  id: 'first',
  origin: 'https://login.example',
  username: 'Test user',
  password: 'Test password',
};
const exclude = 'https://skip.example';
beforeEach(() => {
  fake.file = {};
  fake.protected.clear();
  fake.available = true;
  fake.writeFails = false;
});

it('loads legacy records and encrypts exclusions on edit without retaining passwords in the picker', async () => {
  fake.file = {
    vault: fake.seal(JSON.stringify([login])).toString('base64'),
    never: [exclude],
  };
  const vault = new PasswordVault();
  await vault.load();
  expect(vault.logins[0]).not.toHaveProperty('password');
  expect(await vault.selected(vault.logins[0])).toEqual(login);
  await vault.update(({ never }) => never.push('https://other.example'));
  const persisted = JSON.stringify(fake.file);
  for (const value of [login.origin, login.password, login.username, exclude])
    expect(persisted).not.toContain(value);
  const reopened = new PasswordVault();
  await reopened.load();
  expect(reopened.never).toEqual([exclude, 'https://other.example']);
  expect(await reopened.selected(reopened.logins[0])).toEqual(login);
});

it('refuses updates to an unreadable vault', async () => {
  fake.file = { vault: 'damaged' };
  const vault = new PasswordVault();
  await expect(vault.load()).rejects.toThrow();
  await expect(
    vault.update(({ logins }) => logins.push(login)),
  ).rejects.toThrow();
  expect(fake.file).toEqual({ vault: 'damaged' });
});

it('does not fill or save after OS protection becomes unavailable', async () => {
  const vault = new PasswordVault();
  await vault.load();
  await vault.update(({ logins }) => logins.push(login));
  const original = { ...fake.file };
  fake.available = false;
  await expect(vault.selected(vault.logins[0])).rejects.toThrow();
  await expect(vault.update(({ logins }) => logins.pop())).rejects.toThrow();
  expect(fake.file).toEqual(original);
});

it('serializes edits, invalidates stale selections and rolls back failed writes', async () => {
  const vault = new PasswordVault();
  await vault.load();
  await Promise.all([
    vault.update(({ logins }) => logins.push(login)),
    vault.update(({ never }) => never.push(exclude)),
  ]);
  const entry = vault.logins[0];
  expect(vault.never).toEqual([exclude]);
  fake.writeFails = true;
  await expect(vault.update(({ logins }) => logins.pop())).rejects.toThrow();
  expect(await vault.selected(entry)).toEqual(login);
  fake.writeFails = false;
  await vault.update(({ logins }) => logins.pop());
  expect(await vault.selected(entry)).toBeUndefined();
});

it('persists the Hello requirement inside the vault and preserves it on failed writes', async () => {
  const vault = new PasswordVault();
  await vault.load();
  expect(vault.windowsHello).toBe(false);
  await vault.update((state) => {
    state.windowsHello = true;
    state.logins.push(login);
  });
  expect(fake.file).not.toHaveProperty('windowsHello');
  const reopened = new PasswordVault();
  await reopened.load();
  expect(reopened.windowsHello).toBe(true);
  expect(await reopened.selected(reopened.logins[0])).toEqual(login);
  fake.writeFails = true;
  await expect(
    reopened.update((state) => {
      state.windowsHello = false;
    }),
  ).rejects.toThrow();
  expect(reopened.windowsHello).toBe(true);
  fake.writeFails = false;
  await reopened.update((state) => {
    state.windowsHello = false;
  });
  const normal = new PasswordVault();
  await normal.load();
  expect(normal.windowsHello).toBe(false);
  expect(await normal.selected(normal.logins[0])).toEqual(login);
});
