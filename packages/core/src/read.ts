import { ROLES } from './account-storage.js';
import { DAY_MS } from './drops.js';
import { HttpError, json } from './http.js';
import { chartRange, fill } from './insight-api.js';
import { type Call, notFound, type Route, requireRole } from './router.js';
import type {
  Cursor,
  Issue,
  IssueQuery,
  IssueSort,
  Page,
  PageRequest,
  StoredEvent,
} from './storage.js';

const DONE = ['resolved', 'ignored'];
const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;

const iso = (time: number) => new Date(time).toISOString();

const issueView = (issue: Issue) => ({
  ...issue,
  firstSeen: iso(issue.firstSeen),
  lastSeen: iso(issue.lastSeen),
});

const eventView = ({ payload, ...event }: StoredEvent) => {
  const { eventId: _id, timestamp: _timestamp, ...details } = payload;
  return {
    ...event,
    occurredAt: iso(event.occurredAt),
    receivedAt: iso(event.receivedAt),
    ...details,
  };
};

function pageView<T>(page: Page<T>, view: (item: T) => unknown) {
  return {
    items: page.items.map(view),
    nextCursor: page.next && `${page.next.value}_${page.next.id}`,
  };
}

function parsePage(params: URLSearchParams): PageRequest {
  const limit = Number(params.get('limit') ?? DEFAULT_PAGE);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) {
    throw new HttpError(400, 'invalid_limit', `limit must be from 1 to ${MAX_PAGE}`);
  }
  const cursor = params.get('cursor');
  return cursor === null ? { limit } : { limit, after: parseCursor(cursor) };
}

function parseCursor(cursor: string): Cursor {
  const match = /^(\d{1,15})_([\w-]{1,64})$/.exec(cursor);
  if (!match?.[1] || !match[2]) throw new HttpError(400, 'invalid_cursor', 'Unknown cursor');
  return { value: Number(match[1]), id: match[2] };
}

export const readRoutes: Route[] = [
  [
    'GET',
    'projects',
    async ({ config, who }) => {
      const { databases, limits, storage } = config;
      const [projects, ownLimits, statuses, usage] = await Promise.all([
        storage.listProjects(who.projects),
        storage.listProjectLimits(),
        storage.countByStatus(who.projects),
        storage.listUsage(Math.floor(Date.now() / DAY_MS)),
      ]);
      const items = projects.map((project) => {
        const today = usage.find((row) => row.projectId === project.id);
        return {
          ...project,
          createdAt: iso(project.createdAt),
          // Its numbers are missing then, which must not look like "no errors".
          isUnavailable: storage.isSilent(project.database),
          role: [...ROLES].reverse().find((role) => who.can(project.id, role)),
          // Everything that may still need work: not resolved, and not ignored on purpose.
          activeIssues: statuses
            .filter((row) => row.projectId === project.id && !DONE.includes(row.status))
            .reduce((sum, row) => sum + row.count, 0),
          eventsToday: (today?.stored ?? 0) + (today?.repeated ?? 0),
          // Repeats have a daily limit of their own, of the same size.
          repeatedToday: today?.repeated ?? 0,
          droppedToday: today?.dropped ?? 0,
          maxEventsPerDay:
            ownLimits.find((row) => row.projectId === project.id)?.maxEventsPerDay ??
            limits.maxEventsPerDay,
        };
      });
      const names = databases.flatMap(({ name }) => name ?? []);
      // For whoever can create a project, to choose from.
      return json({ items, ...(who.isOwner && names.length > 0 && { databases: names }) });
    },
  ],
  [
    'GET',
    'projects/:id/issues',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'viewer');
      const { storage } = call.config;
      const page = await storage.listIssues(id, parseIssueQuery(call.query));
      const { buckets, bucketHours, fromHour } = chartRange(TREND_DAYS, 24);
      const ids = page.items.map((issue) => issue.id);
      const trends = await storage.getIssueTrends(ids, fromHour, bucketHours);
      const trendOf = (issueId: string) =>
        fill(
          buckets,
          trends.filter((row) => row.issueId === issueId),
        );
      return json(pageView(page, (issue) => ({ ...issueView(issue), trend: trendOf(issue.id) })));
    },
  ],
  [
    'GET',
    'projects/:id/usage',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'viewer');
      const { limits, storage } = call.config;
      const day = Math.floor(Date.now() / DAY_MS);
      const [usage, own] = await Promise.all([
        storage.getUsage(id, day),
        storage.getProjectLimits(id),
      ]);
      const date = iso(day * DAY_MS).slice(0, 10);
      const maxEventsPerDay = own?.maxEventsPerDay ?? limits.maxEventsPerDay;
      return json({ date, ...usage, maxEventsPerDay });
    },
  ],
  [
    'GET',
    'issues/:id',
    async (call) => {
      const issue = await findIssue(call);
      const facets = await call.config.storage.listIssueFacets(issue.id);
      return json({ ...issueView(issue), ...facets });
    },
  ],
  [
    'GET',
    'issues/:id/events',
    async (call) => {
      const issue = await findIssue(call);
      const page = await call.config.storage.listEvents(issue.id, parsePage(call.query));
      return json(pageView(page, eventView));
    },
  ],
  [
    'GET',
    'events/:id',
    async ({ config, params, who }) => {
      const event = await config.storage.getEvent((params[0] ?? '').toLowerCase(), who.projects);
      if (!event) throw notFound();
      return json(eventView(event));
    },
  ],
];

const SORTS: IssueSort[] = ['lastSeen', 'firstSeen', 'eventCount'];
const TREND_DAYS = 14;

function parseIssueQuery(params: URLSearchParams): IssueQuery {
  const sort = params.get('sort') ?? 'lastSeen';
  if (!SORTS.includes(sort as IssueSort)) {
    throw new HttpError(400, 'invalid_sort', `sort must be one of ${SORTS.join(', ')}`);
  }
  const query: IssueQuery = { ...parsePage(params), sort: sort as IssueSort };
  const statuses = params.getAll('status').slice(0, 30);
  if (statuses.length > 0) query.statuses = statuses;
  for (const name of ['platform', 'release', 'environment', 'text'] as const) {
    const value = params.get(name)?.trim();
    if (value) query[name] = value.slice(0, 200);
  }
  return query;
}

/** The issue in the path, if the caller may see it. */
export async function findIssue(call: Call): Promise<Issue> {
  const issue = await call.config.storage.getIssue(call.params[0] ?? '');
  if (!issue) throw notFound();
  requireRole(call, issue.projectId, 'viewer');
  return issue;
}
