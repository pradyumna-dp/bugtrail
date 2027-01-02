import { derivePasswordProof } from 'bugtrail-core';

export type Role = 'viewer' | 'member' | 'admin';
export type IssueSort = 'lastSeen' | 'firstSeen' | 'eventCount';

export interface Me {
  id: string;
  email: string;
  name: string;
  isOwner: boolean;
}

export interface Project {
  id: string;
  name: string;
  role: Role;
  activeIssues: number;
  /** Repeats included. */
  eventsToday: number;
  repeatedToday: number;
  droppedToday: number;
  maxEventsPerDay: number;
  /** The name of its database, when it is not the main one. */
  database?: string;
  /** Its database does not answer, so the numbers above are missing. */
  isUnavailable?: boolean;
}

export interface Projects {
  items: Project[];
  /** Databases beside the main one, for someone who can create a project. */
  databases?: string[];
}

export interface Status {
  id: string;
  label: string;
  isBuiltIn: boolean;
  /** Its colour and icon in the design system. */
  style: string;
  canBeSet: boolean;
}

export interface StatusChange {
  id: string;
  from: string;
  to: string;
  at: string;
  /** Null when Bugtrail made the change itself. */
  by: string | null;
  note: string | null;
}

export interface Issue {
  id: string;
  projectId: string;
  type: string;
  message: string;
  culprit: string | null;
  status: string;
  platform: string;
  firstRelease: string | null;
  lastRelease: string | null;
  firstSeen: string;
  lastSeen: string;
  eventCount: number;
  /** People it happened to, or 0 when no event says who it was. */
  userCount: number;
  /** Events on each of the last 14 days. */
  trend: number[];
}

export type IssueDetail = Omit<Issue, 'trend'> & { releases: string[]; environments: string[] };

export interface Frame {
  function?: string;
  file?: string;
  line?: number;
  column?: number;
}

export interface ErrorEvent {
  id: string;
  occurredAt: string;
  receivedAt: string;
  platform: string;
  release?: string;
  environment?: string;
  userId?: string;
  installId?: string;
  /** Only in projects that keep it. */
  ip?: string;
  traceId?: string;
  error: { type: string; message: string; frames?: Frame[] };
  context?: Record<string, string | number | boolean>;
  tags?: Record<string, string>;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface Facets {
  releases: string[];
  environments: string[];
  statusCounts: Record<string, number>;
}

export interface ProjectStats {
  from: string;
  bucketHours: number;
  buckets: number;
  series: { platform: string; data: number[] }[];
}

export interface IssueStats {
  from: string;
  bucketHours: number;
  data: number[];
}

export interface Key {
  id: string;
  type: 'ingest' | 'read' | 'agent';
  /** Agent keys only. */
  permissions: ('read' | 'triage' | 'setup')[] | null;
  name: string;
  /** Empty for an agent key that may set up projects and covers none yet. */
  projectIds: string[];
  /** The key itself. Null for read keys, and for ingest keys made by older versions. */
  publicKey: string | null;
  allowedOrigins: string[] | null;
  /** Android package names. */
  allowedApps: string[] | null;
  createdAt: number;
  /** Null for a key that works until it is revoked. */
  expiresAt: number | null;
  revokedAt: number | null;
}

export const isExpired = ({ expiresAt }: Key) => expiresAt !== null && expiresAt <= Date.now();

/** Whether apps can send errors with this key. */
export const canIngest = (key: Key) =>
  key.type === 'ingest' && key.revokedAt === null && !isExpired(key);

export interface Person {
  id: string;
  email: string;
  name: string;
  isOwner: boolean;
  isPending: boolean;
}

export type Member = Person & { role: Role };

export interface AuditEntry {
  at: string;
  actor: string;
  action: string;
  detail: string;
}

export interface Health {
  usesQueue: boolean;
  lastMaintenance: {
    at: string;
    events: number;
    issues: number;
    complete: boolean;
    forSpace?: number;
    /** Databases that could not be cleaned up. */
    failed?: string[];
  } | null;
  failures: { from: string; count: number }[];
  /** `bytes` is null when the storage cannot tell its size. */
  database: {
    bytes: number | null;
    maxBytes: number;
    /** Null when the install has not chosen. */
    whenFull: 'delete-oldest' | 'refuse' | null;
  };
  /** Those beside the main one. */
  databases?: (Health['database'] & { name: string; works: boolean })[];
  projects: {
    id: string;
    name: string;
    database?: string | null;
    maxEventsPerDay: number;
    stored: number;
    repeated: number;
    dropped: number;
    sampled: number;
    /** Alert channels whose last message did not get through. */
    failingAlerts: number;
    /** Events that apps gave up on in the last 7 days, most first. */
    lost: { platform: string; count: number }[];
  }[];
}

export interface ProjectLimits {
  /** Null follows the install. */
  limits: Record<'maxEventsPerDay' | 'eventDays' | 'samplePercent', number | null>;
  defaults: Record<'maxEventsPerDay' | 'eventDays' | 'samplePercent', number>;
}

export interface Privacy {
  storeUserId: boolean;
  storeIp: boolean;
}

export type AlertKind = 'slack' | 'discord' | 'teams' | 'ntfy' | 'webhook' | 'email';

export interface AlertChannel {
  id: string;
  kind: AlertKind;
  name: string;
  /** What may be shown of the destination. The rest never leaves the server. */
  hint: string;
  includeMessage: boolean;
  createdAt: string;
  lastAt: string | null;
  lastError: string | null;
}

export interface Alerts {
  items: AlertChannel[];
  /** False while the install has no key to encrypt with. */
  canStore: boolean;
  canEmail: boolean;
  maxPerHour: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The UI is served next to the API, whatever path both are mounted on. */
const base = () => new URL('api/v1/', document.baseURI.replace(/[?#].*$/, '')).href;

/** The address SDKs send to. */
export const serviceUrl = () => base().replace(/\/api\/v1\/$/, '');

/** Called when the session has ended, so the app can show the login page. */
let onLoggedOut = () => {};
export function whenLoggedOut(callback: () => void) {
  onLoggedOut = callback;
}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(base() + path, {
      method,
      credentials: 'same-origin',
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new ApiError(0, 'offline', 'Bugtrail did not answer. Check your connection.');
  }
  const answer = (await response.json().catch(() => null)) as
    | (T & { error?: { code: string; message: string } })
    | null;
  if (response.ok && answer) return answer;
  const { code = 'unknown', message = `The server answered ${response.status}` } =
    answer?.error ?? {};
  if (code === 'not_logged_in' && path !== 'auth/me') onLoggedOut();
  throw new ApiError(response.status, code, message);
}

export const get = <T>(path: string) => call<T>('GET', path);
export const post = <T = unknown>(path: string, body: unknown = {}) => call<T>('POST', path, body);

/** The password itself stays in the browser. */
async function proofOf(email: string, password: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error(
      'Logging in needs HTTPS. Open Bugtrail with an address that starts with https.',
    );
  }
  const { salt, iterations } = await post<{ salt: string; iterations: number }>('auth/salt', {
    email,
  });
  return derivePasswordProof(password, salt, iterations);
}

export async function logIn(email: string, password: string): Promise<Me> {
  return post('auth/login', { email, proof: await proofOf(email, password) });
}

export async function acceptInvitation(
  invitation: { token: string; email: string },
  name: string,
  password: string,
): Promise<Me> {
  const proof = await proofOf(invitation.email, password);
  return post('auth/accept', { token: invitation.token, name, proof });
}
