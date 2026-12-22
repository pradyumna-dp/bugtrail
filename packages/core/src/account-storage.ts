/** All times are Unix milliseconds. */

/** What a person may do in a project. Each role includes the ones before it. */
export const ROLES = ['viewer', 'member', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export interface User {
  id: string;
  /** Lower case. */
  email: string;
  name: string;
  /** An owner may do everything in every project. */
  isOwner: boolean;
  createdAt: number;
  /** Null until the invitation is accepted. */
  passwordHash: string | null;
  failedLogins: number;
  lockedUntil: number | null;
  inviteHash: string | null;
  inviteExpiresAt: number | null;
}

export interface Membership {
  projectId: string;
  userId: string;
  role: Role;
}

export interface Session {
  /** SHA-256 of the token in the cookie. The token itself is never stored. */
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

export interface AuditEntry {
  at: number;
  /** Who did it, as shown to people. */
  actor: string;
  /** What was done, such as "key.revoke". */
  action: string;
  projectId: string | null;
  detail: string;
}

/** The part of a StorageAdapter that holds people, sessions and the audit log. */
export interface AccountStorage {
  /** Stores the value unless the key has one already. Returns the value that is now stored. */
  ensureMeta(key: string, value: string): Promise<string>;

  renameProject(id: string, name: string): Promise<void>;

  /** Rejects when the email is taken. */
  createUser(user: User): Promise<void>;
  /** Replaces every field except the ID and email. */
  updateUser(user: User): Promise<void>;
  /** Also deletes the person's roles and sessions. */
  deleteUser(id: string): Promise<void>;
  getUser(id: string): Promise<User | null>;
  findUserByEmail(email: string): Promise<User | null>;
  findUserByInvite(inviteHash: string): Promise<User | null>;
  /** Everyone, by email. */
  listUsers(): Promise<User[]>;
  /** Adds one failed login in the database itself, so that parallel guesses all count. */
  countFailedLogin(userId: string, lockAfter: number, lockedUntil: number): Promise<void>;

  /** Null removes the person from the project. */
  setRole(projectId: string, userId: string, role: Role | null): Promise<void>;
  listMemberships(filter: { projectId: string } | { userId: string }): Promise<Membership[]>;

  /** Also deletes the person's expired sessions. */
  createSession(session: Session): Promise<void>;
  findSession(tokenHash: string): Promise<Session | null>;
  deleteSession(tokenHash: string): Promise<void>;
  deleteSessions(userId: string): Promise<void>;

  addAudit(entry: AuditEntry): Promise<void>;
  /** Newest first. */
  listAudit(projectId: string, limit: number): Promise<AuditEntry[]>;
}
