import { ROLES, type Role, type User } from './account-storage.js';
import { randomToken, sha256Hex } from './crypto.js';
import { HttpError } from './http.js';
import type { StorageAdapter } from './storage.js';

const HOUR_MS = 3_600_000;
const INVITE_MS = 7 * 24 * HOUR_MS;
const SESSION_MS = 30 * 24 * HOUR_MS;
const LOCK_AFTER = 10;
const LOCK_MS = 5 * 60_000;

/** Rounds of PBKDF2-SHA-256 that turn a password into its proof. */
export const PASSWORD_ITERATIONS = 600_000;

/**
 * Passwords never reach the server. The browser stretches the password with PBKDF2 and sends the
 * result, the proof; the server stores only a hash of that. Guessing from a stolen database costs a
 * full PBKDF2 run per guess, and what is stored cannot be used to log in. The slow part runs in the
 * browser because Cloudflare's free plan allows a request 10 ms of processing.
 */
export async function derivePasswordProof(
  password: string,
  salt: string,
  iterations = PASSWORD_ITERATIONS,
): Promise<string> {
  const encode = (text: string) => new TextEncoder().encode(text);
  const key = await crypto.subtle.importKey(
    'raw',
    encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encode(salt), iterations },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Made from a secret of this install, so it says nothing about whether the email has an account. */
export async function passwordSalt(storage: StorageAdapter, email: string): Promise<string> {
  const secret = await storage.ensureMeta('salt_secret', randomToken());
  return sha256Hex(`${secret}\n${normalizeEmail(email)}`);
}

export interface Invitation {
  user: User;
  /** Goes into a link, once. Only its hash is stored. */
  token: string;
}

/** Creates a person who has yet to choose a password. Rejects when the email is taken. */
export async function inviteUser(
  storage: StorageAdapter,
  input: { email: string; isOwner?: boolean },
): Promise<Invitation> {
  const email = normalizeEmail(input.email);
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 200) {
    throw new Error(`"${input.email}" is not an email address`);
  }
  const token = randomToken();
  const user: User = {
    id: crypto.randomUUID(),
    email,
    name: email.slice(0, email.indexOf('@')),
    isOwner: input.isOwner ?? false,
    createdAt: Date.now(),
    passwordHash: null,
    failedLogins: 0,
    lockedUntil: null,
    inviteHash: await sha256Hex(token),
    inviteExpiresAt: Date.now() + INVITE_MS,
  };
  await storage.createUser(user);
  return { user, token };
}

/** A new link for someone whose invitation ran out or who forgot their password. */
export async function renewInvitation(storage: StorageAdapter, user: User): Promise<Invitation> {
  const token = randomToken();
  const renewed = {
    ...user,
    inviteHash: await sha256Hex(token),
    inviteExpiresAt: Date.now() + INVITE_MS,
  };
  await storage.updateUser(renewed);
  return { user: renewed, token };
}

export async function findInvited(storage: StorageAdapter, token: string): Promise<User> {
  const user = await storage.findUserByInvite(await sha256Hex(token));
  if (!user || (user.inviteExpiresAt ?? 0) <= Date.now()) {
    throw new HttpError(404, 'invalid_invite', 'This link has expired or was already used');
  }
  return user;
}

export async function acceptInvitation(
  storage: StorageAdapter,
  input: { token: string; name: string; proof: string },
): Promise<User> {
  const user = await findInvited(storage, input.token);
  const accepted: User = {
    ...user,
    name: input.name,
    passwordHash: await sha256Hex(input.proof),
    failedLogins: 0,
    lockedUntil: null,
    inviteHash: null,
    inviteExpiresAt: null,
  };
  await storage.updateUser(accepted);
  // After a reset, whoever was logged in with the old password no longer is.
  await storage.deleteSessions(user.id);
  return accepted;
}

export async function checkPassword(
  storage: StorageAdapter,
  input: { email: string; proof: string },
): Promise<User> {
  // One message for a wrong email and a wrong password, so neither can be probed.
  const wrong = new HttpError(401, 'wrong_login', 'The email or password is wrong');
  const hash = await sha256Hex(input.proof);
  const user = await storage.findUserByEmail(normalizeEmail(input.email));
  if (!user?.passwordHash) throw wrong;
  if (user.lockedUntil !== null && user.lockedUntil > Date.now()) {
    throw new HttpError(429, 'locked', 'Too many wrong passwords. Try again in a few minutes', {
      'retry-after': String(Math.ceil((user.lockedUntil - Date.now()) / 1000)),
    });
  }
  if (user.passwordHash !== hash) {
    await storage.countFailedLogin(user.id, LOCK_AFTER, Date.now() + LOCK_MS);
    throw wrong;
  }
  if (user.failedLogins > 0 || user.lockedUntil !== null) {
    await storage.updateUser({ ...user, failedLogins: 0, lockedUntil: null });
  }
  return user;
}

export async function startSession(storage: StorageAdapter, user: User): Promise<string> {
  const token = randomToken();
  const createdAt = Date.now();
  await storage.createSession({
    tokenHash: await sha256Hex(token),
    userId: user.id,
    createdAt,
    expiresAt: createdAt + SESSION_MS,
  });
  return token;
}

const COOKIE = 'bugtrail_session';

export function sessionToken(request: Request): string | null {
  const cookies = request.headers.get('cookie') ?? '';
  return new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(cookies)?.[1] ?? null;
}

/** Null ends the session in the browser. */
export function sessionCookie(request: Request, basePath: string, token: string | null): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  const age = token ? SESSION_MS / 1000 : 0;
  return `${COOKIE}=${token ?? ''}; Path=${basePath || '/'}; Max-Age=${age}; HttpOnly; SameSite=Strict${secure}`;
}

/** Whoever is asking: a person who logged in, or a read key. */
export interface Principal {
  /** How the audit log and status history name them. */
  label: string;
  user: User | null;
  isOwner: boolean;
  /** The projects they can see. */
  projects: readonly string[] | 'all';
  can(projectId: string, role: Role): boolean;
}

export async function userPrincipal(storage: StorageAdapter, user: User): Promise<Principal> {
  const label = user.name || user.email;
  if (user.isOwner) return { label, user, isOwner: true, projects: 'all', can: () => true };
  const memberships = await storage.listMemberships({ userId: user.id });
  const roles = new Map(memberships.map(({ projectId, role }) => [projectId, ROLES.indexOf(role)]));
  return {
    label,
    user,
    isOwner: false,
    projects: [...roles.keys()],
    can: (projectId, role) => (roles.get(projectId) ?? -1) >= ROLES.indexOf(role),
  };
}

/** Returns null when nobody is logged in. */
export async function sessionPrincipal(
  storage: StorageAdapter,
  request: Request,
): Promise<Principal | null> {
  const token = sessionToken(request);
  if (!token) return null;
  const session = await storage.findSession(await sha256Hex(token));
  if (!session || session.expiresAt <= Date.now()) return null;
  const user = await storage.getUser(session.userId);
  return user && userPrincipal(storage, user);
}

/**
 * Refuses a change that another website started. The cookie is SameSite=Strict already; this also
 * covers other apps on the same domain, which count as the same site.
 */
export function requireSameOrigin(request: Request): void {
  const site = request.headers.get('sec-fetch-site');
  const origin = request.headers.get('origin');
  const same = site ? site === 'same-origin' : origin === new URL(request.url).origin;
  if (!same) throw new HttpError(403, 'cross_origin', 'This request came from another website');
}
