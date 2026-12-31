export interface SavedLogin {
  id: string;
  origin: string;
  username: string;
  password: string;
}
export interface PasswordList {
  windowsHello: boolean | null;
  verificationError?: string;
  logins: { id: string; origin: string; username: string }[];
  never: string[];
  error: string | null;
}
export type PasswordCommand =
  | { type: 'list' }
  | { type: 'windows-hello'; enabled: boolean }
  | { type: 'delete'; id: string }
  | { type: 'allow'; origin: string };

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;

// Logins are keyed by the page's origin, so http and https never share one.
export function loginOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
}
// Logins are only saved and filled where the connection is private: https,
// or http on this computer (local development).
export function secureLoginOrigin(url: string): string | null {
  const origin = loginOrigin(url);
  if (!origin) return null;
  const { protocol, hostname } = new URL(origin);
  return protocol === 'https:' ||
    ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
    ? origin
    : null;
}
export function parseVault(json: string): SavedLogin[] {
  return parseStoredVault(json).logins;
}
export function parseStoredVault(json: string) {
  const data: unknown = JSON.parse(json);
  const windowsHello =
    !!data &&
    typeof data === 'object' &&
    'windowsHello' in data &&
    data.windowsHello === true &&
    'logins' in data;
  const value: unknown = windowsHello ? data.logins : data;
  if (
    !Array.isArray(value) ||
    !value.every(
      (item: Partial<SavedLogin>) =>
        item &&
        text(item.id, 64) &&
        text(item.origin, 2048) &&
        loginOrigin(item.origin) === item.origin &&
        text(item.username, 1024) &&
        text(item.password, 1024) &&
        item.password !== '',
    )
  )
    throw new Error('Invalid password vault');
  return { logins: value as SavedLogin[], windowsHello };
}
export function parsePasswordCommand(value: unknown): PasswordCommand {
  const v = value as Partial<{ type: string; id: unknown; origin: unknown }>;
  if (v?.type === 'list') return { type: 'list' };
  if (
    v?.type === 'windows-hello' &&
    'enabled' in v &&
    typeof v.enabled === 'boolean'
  )
    return { type: 'windows-hello', enabled: v.enabled };
  if (v?.type === 'delete' && text(v.id, 64))
    return { type: 'delete', id: v.id };
  if (v?.type === 'allow' && text(v.origin, 2048))
    return { type: 'allow', origin: v.origin };
  throw new Error('Invalid password command');
}
