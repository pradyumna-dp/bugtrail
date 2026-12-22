import type { BugtrailEvent, Platform } from './event.js';

/** All times are Unix milliseconds. */

export interface Project {
  id: string;
  name: string;
  createdAt: number;
}

export type KeyType = 'ingest' | 'read';

export interface KeyRecord {
  id: string;
  type: KeyType;
  name: string;
  /** SHA-256 of the key, as hex. The key itself is never stored. */
  hash: string;
  /** The projects the key may touch. An ingest key has exactly one. */
  projectIds: string[];
  /** Web origins allowed to send with this key. Null means no restriction. */
  allowedOrigins: string[] | null;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
}

export interface NewIssue {
  id: string;
  fingerprint: string;
  type: string;
  message: string;
  /** Where the error was thrown, such as "submit (checkout.js)". */
  culprit: string | null;
}

export interface Issue extends NewIssue {
  projectId: string;
  status: string;
  /** The platform and release that first and last reported the issue. */
  platform: Platform;
  firstRelease: string | null;
  lastRelease: string | null;
  firstSeen: number;
  lastSeen: number;
  eventCount: number;
}

export interface StoredEvent {
  id: string;
  projectId: string;
  issueId: string;
  occurredAt: number;
  receivedAt: number;
  /** The event after scrubbing. The raw payload is never stored. */
  payload: BugtrailEvent;
}

export interface RecordEventInput {
  issue: NewIssue;
  event: Omit<StoredEvent, 'issueId'>;
  /** Events the project may store on the UTC day the event arrived. */
  maxEventsPerDay: number;
}

export type RecordEventResult = 'stored' | 'duplicate' | 'over_quota';

/** Days since the Unix epoch, in UTC. */
export type Day = number;

export interface Usage {
  stored: number;
  /** Approximate: drops are counted in groups, to keep a flood from causing database writes. */
  dropped: number;
}

export interface ExpiryRequest {
  /** Delete events received before this time. */
  eventsBefore: number;
  /** Delete issues last seen before this time, unless they still have events. */
  issuesBefore: number;
  /** The most events, and the most issues, to delete in this call. */
  limit: number;
}

/** Position after the last item of a page. Lists are ordered by time, then ID, newest first. */
export interface Cursor {
  time: number;
  id: string;
}

export interface PageRequest {
  limit: number;
  after?: Cursor;
}

export interface Page<T> {
  items: T[];
  next: Cursor | null;
}

/** Thrown by checkSchema when the database is missing migrations. */
export class SchemaOutdatedError extends Error {
  override name = 'SchemaOutdatedError';
}

/**
 * The contract every database adapter implements.
 * Check an implementation with runStorageAdapterTests() from bugtrail-testkit.
 */
export interface StorageAdapter {
  /** Throws SchemaOutdatedError, naming the fix, when migrations are missing. */
  checkSchema(): Promise<void>;

  createProject(project: Project): Promise<void>;
  createKey(key: KeyRecord): Promise<void>;
  findKeyByHash(hash: string): Promise<KeyRecord | null>;

  /**
   * Stores an event and adds it to its issue, creating the issue if needed, in one transaction.
   * Nothing changes when the project already has the event ID, or has used up its daily quota.
   */
  recordEvent(input: RecordEventInput): Promise<RecordEventResult>;
  addDropped(projectId: string, day: Day, count: number): Promise<void>;
  getUsage(projectId: string, day: Day): Promise<Usage>;
  /** Deletes one batch of old data. The caller repeats it until less than `limit` is deleted. */
  deleteExpired(request: ExpiryRequest): Promise<{ events: number; issues: number }>;

  listProjects(ids: readonly string[]): Promise<Project[]>;
  listIssues(projectId: string, page: PageRequest): Promise<Page<Issue>>;
  getIssue(id: string): Promise<Issue | null>;
  listEvents(issueId: string, page: PageRequest): Promise<Page<StoredEvent>>;
  /** Event IDs come from clients, so a lookup is always limited to the caller's projects. */
  getEvent(id: string, projectIds: readonly string[]): Promise<StoredEvent | null>;
}
