import { DAY_MS } from './drops.js';
import { HttpError, json } from './http.js';
import { type Call, notFound, type Route, requireRole } from './router.js';
import type { Cursor, Issue, Page, PageRequest, StoredEvent } from './storage.js';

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
    nextCursor: page.next && `${page.next.time}_${page.next.id}`,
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
  return { time: Number(match[1]), id: match[2] };
}

export const readRoutes: Route[] = [
  [
    'GET',
    'projects',
    async ({ config, who }) => {
      const projects = await config.storage.listProjects(who.projects);
      return json({ items: projects.map((p) => ({ ...p, createdAt: iso(p.createdAt) })) });
    },
  ],
  [
    'GET',
    'projects/:id/issues',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'viewer');
      const page = await call.config.storage.listIssues(id, parsePage(call.query));
      return json(pageView(page, issueView));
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
      const usage = await storage.getUsage(id, day);
      const date = iso(day * DAY_MS).slice(0, 10);
      return json({ date, ...usage, maxEventsPerDay: limits.maxEventsPerDay });
    },
  ],
  ['GET', 'issues/:id', async (call) => json(issueView(await findIssue(call)))],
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

/** The issue in the path, if the caller may see it. */
export async function findIssue(call: Call): Promise<Issue> {
  const issue = await call.config.storage.getIssue(call.params[0] ?? '');
  if (!issue) throw notFound();
  requireRole(call, issue.projectId, 'viewer');
  return issue;
}
