import type { AccountStorage } from './account-storage.js';
import type { AlertKind } from './alert-formats.js';
import type { BugtrailEvent, Platform } from './event.js';
import type { CustomStatus, IssueState, StatusChange } from './status.js';

/** All times are Unix milliseconds. */

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  /** The name of the database that holds its errors. Left out for the main one. */
  database?: string;
}

/** A project's own settings. What is left out follows the settings of the whole install. */
export interface ProjectLimits {
  maxEventsPerDay?: number;
  /** Events are deleted this many days after they arrived. */
  eventDays?: number;
  /** The share of events that is stored, from 1 to 100. */
  samplePercent?: number;
  /** False removes the user ID from events before they are stored. */
  storeUserId?: boolean;
  /** True keeps the IP address that an event from a browser or device came from. */
  storeIp?: boolean;
}

/** Picks the events of one person, or those that say something. Every part given has to match. */
export interface EventFilter {
  userId?: string;
  installId?: string;
  /** Part of any text in the event, such as its message, a tag or the page address, in any case. */
  text?: string;
  /** Received at or after this time. */
  from?: number;
  /** Received at or before this time. */
  to?: number;
}

/** `ingest` keys send errors, `read` keys read them, and `agent` keys are for coding agents. */
export type KeyType = 'ingest' | 'read' | 'agent';

/**
 * What an agent key may do: read errors, change the status of issues, or set up new projects and
 * ingest keys.
 */
export const AGENT_PERMISSIONS = ['read', 'triage', 'setup'] as const;
export type AgentPermission = (typeof AGENT_PERMISSIONS)[number];

export interface KeyRecord {
  id: string;
  type: KeyType;
  name: string;
  /** SHA-256 of the key, as hex. */
  hash: string;
  /**
   * The key itself, for ingest keys only: they ship inside apps, so they are no secret. Null for read
   * keys, which are never stored, and for ingest keys made by older versions.
   */
  publicKey: string | null;
  /** The projects the key may touch. An ingest key has exactly one. */
  projectIds: string[];
  /** Agent keys only; null for the others. */
  permissions: AgentPermission[] | null;
  /** Web origins allowed to send with this key. Null means no restriction. */
  allowedOrigins: string[] | null;
  /** Android package names whose events this key accepts. Null means no restriction. */
  allowedApps: string[] | null;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
}

/** Where alerts of one project go. */
export interface AlertChannel {
  id: string;
  projectId: string;
  kind: AlertKind;
  name: string;
  /** What people may see of the destination, such as its host name. */
  hint: string;
  /** The address and any password, encrypted. */
  sealed: string;
  /** False leaves the error's message out of what is sent. */
  includeMessage: boolean;
  /** The address of this install, for links. */
  serviceUrl: string;
  createdAt: number;
  /** When something was last sent, and what went wrong with it. */
  lastAt: number | null;
  lastError: string | null;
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
  /** How many different people it happened to, as far as events say who they were. */
  userCount: number;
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
  /** Stands for whoever the event happened to, to count each of them once. Null when unknown. */
  person: string | null;
  /**
   * Identifies the event's content, without its ID and time. An event is a repeat when the project
   * stored one with the same hash within the window. Null turns repeats off for this event.
   */
  contentHash: string | null;
  repeatWindowMs: number;
  /** Events, and separately repeats, the project may record on the UTC day the event arrived. */
  maxEventsPerDay: number;
}

/**
 * - `stored`: the event was stored and counted.
 * - `repeated`: it was counted on its issue, but only its ID was kept.
 * - `duplicate`: this event ID was recorded before, so nothing changed.
 * - `over_quota`, `over_repeat_quota`: the day's limit was reached, so nothing changed.
 * - `no_project`: the project was deleted, so nothing changed.
 */
export type RecordEventResult =
  'stored' | 'repeated' | 'duplicate' | 'over_quota' | 'over_repeat_quota' | 'no_project';

export type NewStatusChange = Omit<StatusChange, 'from'> & {
  /** Change the issue only while it has this status. */
  onlyFrom?: string;
};

/** Days since the Unix epoch, in UTC. */
export type Day = number;

/** Hours since the Unix epoch, in UTC. */
export type Hour = number;

export interface Usage {
  stored: number;
  repeated: number;
  /** Approximate: drops are counted in groups, to keep a flood from causing database writes. */
  dropped: number;
  /** Approximate, like `dropped`: events left out by sampling. */
  sampled: number;
}

export interface ExpiryRequest {
  /** Now, to work out the age limit of a project with its own `eventDays`. */
  now: number;
  /** Delete events received before this time, in projects without their own `eventDays`. */
  eventsBefore: number;
  /** Delete issues last seen before this time, unless they still have events. */
  issuesBefore: number;
  /** The most events, and the most issues, to delete in this call. */
  limit: number;
}

/** What was uploaded for one built file of a release, split into parts. */
export interface NewSourceMap {
  id: string;
  projectId: string;
  release: string;
  /** Path of the built file below the folder that was uploaded, such as "assets/index.js". */
  file: string;
  uploadedAt: number;
  /** Sorted by the position in the built file at which each part starts. */
  parts: { line: number; column: number; data: string }[];
}

export interface SourceMapQuery {
  projectId: string;
  release: string;
  /** For each position, the paths its file may have been uploaded as. The longest one wins. */
  positions: { files: string[]; line: number; column: number }[];
  /** Now. A map that is still in use is kept. */
  at: number;
}

export interface SourceMapRelease {
  release: string;
  files: number;
  bytes: number;
  uploadedAt: number;
}

/** Position after the last item of a page: what the list is sorted by, then the ID, highest first. */
export interface Cursor {
  value: number;
  id: string;
}

export interface PageRequest {
  limit: number;
  after?: Cursor;
}

export type IssueSort = 'lastSeen' | 'firstSeen' | 'eventCount';

/** Every filter that is given has to match. */
export interface IssueQuery extends PageRequest {
  sort?: IssueSort;
  statuses?: readonly string[];
  platform?: string;
  release?: string;
  environment?: string;
  /** Part of the type, message or culprit, in any case. */
  text?: string;
}

/** Newest first. */
export interface Facets {
  releases: string[];
  environments: string[];
}

export interface TrendPoint {
  /** Which time slot, counting from the first. */
  bucket: number;
  count: number;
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
export interface StorageAdapter extends AccountStorage {
  /** Throws SchemaOutdatedError, naming the fix, when migrations are missing. */
  checkSchema(): Promise<void>;
  /**
   * The space the whole database takes, in bytes, or null when the database cannot tell. Without
   * this method, the health page shows no size.
   */
  getDatabaseSize?(): Promise<number | null>;
  /**
   * Deletes up to `limit` events, oldest first, from all projects, and tells the size of the
   * database afterwards. Issues and their counts stay. Without this method, `delete-oldest` does
   * nothing.
   */
  deleteOldestEvents?(limit: number): Promise<{ events: number; bytes: number | null }>;

  createProject(project: Project): Promise<void>;
  createKey(key: KeyRecord): Promise<void>;
  findKeyByHash(hash: string): Promise<KeyRecord | null>;
  /** Every key, revoked ones included, oldest first. */
  listKeys(): Promise<KeyRecord[]>;
  /** Returns false when there is no such key, or it was revoked before. */
  revokeKey(id: string, revokedAt: number): Promise<boolean>;
  /** Lets a key cover one more project, such as one an agent has just created. */
  addKeyProject(keyId: string, projectId: string): Promise<void>;

  /**
   * Records an event and adds it to its issue, creating the issue if needed, in one transaction.
   * `isNew` tells whether it created the issue.
   */
  recordEvent(
    input: RecordEventInput,
  ): Promise<{ result: RecordEventResult; issue: IssueState | null; isNew: boolean }>;
  addDropped(projectId: string, day: Day, count: number): Promise<void>;
  addSampled(projectId: string, day: Day, count: number): Promise<void>;

  /** Counts events that an app gave up on before they reached the server. */
  addLost(projectId: string, day: Day, platform: Platform, count: number): Promise<void>;
  /** Sums them up from this day on. */
  listLost(fromDay: Day): Promise<{ projectId: string; platform: Platform; count: number }[]>;

  /** Null when there is no such project. */
  getProjectLimits(projectId: string): Promise<ProjectLimits | null>;
  /** Replaces all of them. */
  setProjectLimits(projectId: string, limits: ProjectLimits): Promise<void>;
  /** Every project that has limits of its own. */
  listProjectLimits(): Promise<(ProjectLimits & { projectId: string })[]>;
  /** Takes a project away from every key. A key that is left without any is deleted. */
  removeProjectKeys(projectId: string): Promise<void>;
  /**
   * Deletes a project and everything in it, except the audit log. Deletes at most `limit` events in
   * one call, after the keys, and returns false while some are left: call it again until true.
   */
  deleteProject(projectId: string, limit: number): Promise<boolean>;

  /** How many events of a project match, and in how many issues. */
  countEvents(projectId: string, filter: EventFilter): Promise<{ events: number; issues: number }>;
  /**
   * Deletes up to `limit` matching events. An issue left without events is deleted with them, and
   * any other takes its message from an event that stays. `done` is false while some may be left.
   */
  deleteEvents(
    projectId: string,
    filter: EventFilter,
    limit: number,
  ): Promise<{ events: number; issues: number; done: boolean }>;
  /** Forgets that this person was affected, in every issue of the project. */
  forgetPerson(projectId: string, person: string): Promise<void>;
  getUsage(projectId: string, day: Day): Promise<Usage>;
  /**
   * Deletes one batch of old data, and source maps not used since `issuesBefore`. The caller repeats it until less than `limit` is deleted.
   */
  deleteExpired(request: ExpiryRequest): Promise<{ events: number; issues: number }>;

  /** 'all' is for administration; a request from outside must name the projects its key covers. */
  /**
   * Changes the status of issues in one project, and records when an issue was resolved and in which
   * release. Skips an issue that has the status already, or that `onlyFrom` rules out. Returns the
   * IDs of the changes that were made.
   */
  changeStatuses(projectId: string, changes: readonly NewStatusChange[]): Promise<string[]>;
  /** Newest first, without changes that were undone. */
  listStatusChanges(issueId: string): Promise<StatusChange[]>;
  /** Puts the issue back to its previous status. Returns false unless it is the latest change. */
  undoStatusChange(issueId: string, changeId: string, at: number): Promise<boolean>;

  /** Events of each issue in slots of `bucketHours`, leaving out empty slots. */
  getIssueTrends(
    issueIds: readonly string[],
    fromHour: Hour,
    bucketHours: number,
  ): Promise<(TrendPoint & { issueId: string })[]>;
  getProjectTrend(
    projectId: string,
    fromHour: Hour,
    bucketHours: number,
  ): Promise<(TrendPoint & { platform: Platform })[]>;
  listFacets(projectId: string): Promise<Facets>;
  listIssueFacets(issueId: string): Promise<Facets>;
  countByStatus(
    projectIds: readonly string[] | 'all',
  ): Promise<{ projectId: string; status: string; count: number }[]>;
  /** Usage of every project that received something that day. */
  listUsage(day: Day): Promise<(Usage & { projectId: string })[]>;

  /** Counts events that could not be stored. */
  addFailures(hour: Hour, count: number): Promise<void>;
  /** Oldest first. */
  listFailures(fromHour: Hour): Promise<{ hour: Hour; count: number }[]>;
  /** Deletes chart data and failure counts. This reads all of them, so call it once a day. */
  deleteOldCounts(beforeHour: Hour): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;

  /** Replaces the map of the same project, release and file. */
  saveSourceMap(map: NewSourceMap): Promise<void>;
  /** The data of the part that covers each position, or null. */
  findSourceMapParts(query: SourceMapQuery): Promise<(string | null)[]>;
  /** Last uploaded first. */
  listSourceMaps(projectId: string): Promise<SourceMapRelease[]>;
  /** Returns how many files were deleted. */
  deleteSourceMaps(projectId: string, release: string): Promise<number>;

  createAlertChannel(channel: AlertChannel): Promise<void>;
  /** Oldest first. */
  listAlertChannels(projectId: string | 'all'): Promise<AlertChannel[]>;
  /** Returns false when the project has no such channel. */
  deleteAlertChannel(projectId: string, id: string): Promise<boolean>;
  noteAlertResult(id: string, at: number, error: string | null): Promise<void>;
  /** Counts one more alert, and returns how many that makes this hour. */
  countAlert(projectId: string, hour: Hour): Promise<number>;
  /** Clears the counts of the hours before this one, and returns by how much they passed the limit. */
  takeHeldAlerts(beforeHour: Hour, limit: number): Promise<{ projectId: string; count: number }[]>;

  /** By position. */
  listStatuses(projectId: string): Promise<CustomStatus[]>;
  /** Creates or replaces. */
  saveStatus(status: CustomStatus): Promise<void>;
  /** Returns false when an issue still has the status. */
  deleteStatus(projectId: string, id: string): Promise<boolean>;

  listProjects(ids: readonly string[] | 'all'): Promise<Project[]>;
  listIssues(projectId: string, query: IssueQuery): Promise<Page<Issue>>;
  getIssue(id: string): Promise<Issue | null>;
  listEvents(issueId: string, page: PageRequest): Promise<Page<StoredEvent>>;
  /** Event IDs come from clients, so a lookup is always limited to the caller's projects. */
  getEvent(id: string, projectIds: readonly string[] | 'all'): Promise<StoredEvent | null>;
}
