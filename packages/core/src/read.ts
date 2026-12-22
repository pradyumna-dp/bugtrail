import { authenticate } from './auth.js';
import type { ResolvedConfig } from './config.js';
import { DAY_MS } from './drops.js';
import { HttpError, json } from './http.js';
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

/** `path` is the part after /api/v1/. Returns null when no read route matches. */
export async function read(
  request: Request,
  path: string,
  config: ResolvedConfig,
): Promise<Response | null> {
  const [collection, id, child, ...extra] = path.split('/');
  const route = [collection, id === undefined ? null : ':id', child].filter(Boolean).join('/');
  const known = [
    'projects',
    'projects/:id/issues',
    'projects/:id/usage',
    'issues/:id',
    'issues/:id/events',
    'events/:id',
  ];
  if (extra.length > 0 || !known.includes(route)) return null;

  const { storage } = config;
  const bearer = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const { projectIds } = await authenticate((hash) => storage.findKeyByHash(hash), bearer, 'read');
  const params = new URL(request.url).searchParams;

  // Another project's data answers exactly like data that does not exist.
  const notFound = () => new HttpError(404, 'not_found', 'Not found');

  if (id === undefined) {
    const projects = await storage.listProjects(projectIds);
    return json({ items: projects.map((p) => ({ ...p, createdAt: iso(p.createdAt) })) });
  }
  if (route === 'projects/:id/issues') {
    if (!projectIds.includes(id)) throw notFound();
    return json(pageView(await storage.listIssues(id, parsePage(params)), issueView));
  }
  if (route === 'projects/:id/usage') {
    if (!projectIds.includes(id)) throw notFound();
    const day = Math.floor(Date.now() / DAY_MS);
    const usage = await storage.getUsage(id, day);
    const date = iso(day * DAY_MS).slice(0, 10);
    return json({ date, ...usage, maxEventsPerDay: config.limits.maxEventsPerDay });
  }
  if (route === 'events/:id') {
    const event = await storage.getEvent(id.toLowerCase(), projectIds);
    if (!event) throw notFound();
    return json(eventView(event));
  }
  const issue = await storage.getIssue(id);
  if (!issue || !projectIds.includes(issue.projectId)) throw notFound();
  if (route === 'issues/:id') return json(issueView(issue));
  return json(pageView(await storage.listEvents(issue.id, parsePage(params)), eventView));
}
