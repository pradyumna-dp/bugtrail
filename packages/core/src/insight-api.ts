import { DAY_MS } from './drops.js';
import { PLATFORMS } from './event.js';
import { HttpError, json } from './http.js';
import { LAST_MAINTENANCE } from './maintenance.js';
import { findIssue } from './read.js';
import { type Route, requireRole } from './router.js';

export const HOUR_MS = 3_600_000;

/** Days a chart can cover, with the hours in each of its bars. */
const RANGES: Record<string, number> = { 1: 1, 7: 6, 14: 12, 30: 24, 90: 72 };

/** A chart's time slots. They line up with UTC midnight, and the last one includes now. */
export function chartRange(days: number, bucketHours: number, now = Date.now()) {
  const buckets = (days * 24) / bucketHours;
  const lastBucket = Math.floor(now / HOUR_MS / bucketHours);
  return { buckets, bucketHours, fromHour: (lastBucket - buckets + 1) * bucketHours };
}

export function fill(buckets: number, counts: readonly { bucket: number; count: number }[]) {
  const data = new Array<number>(buckets).fill(0);
  for (const { bucket, count } of counts) if (bucket < buckets) data[bucket] = count;
  return data;
}

function parseRange(query: URLSearchParams) {
  const days = query.get('days') ?? '14';
  const bucketHours = Object.hasOwn(RANGES, days) ? RANGES[days] : undefined;
  if (!bucketHours) {
    const allowed = Object.keys(RANGES).join(', ');
    throw new HttpError(400, 'invalid_days', `days must be one of ${allowed}`);
  }
  return chartRange(Number(days), bucketHours);
}

const rangeView = ({ bucketHours, fromHour }: ReturnType<typeof chartRange>) => ({
  from: new Date(fromHour * HOUR_MS).toISOString(),
  bucketHours,
});

export const insightRoutes: Route[] = [
  [
    'GET',
    'projects/:id/stats',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'viewer');
      const range = parseRange(call.query);
      const rows = await call.config.storage.getProjectTrend(id, range.fromHour, range.bucketHours);
      const series = PLATFORMS.map((platform) => ({
        platform,
        data: fill(
          range.buckets,
          rows.filter((row) => row.platform === platform),
        ),
      })).filter(({ data }) => data.some((count) => count > 0));
      return json({ ...rangeView(range), buckets: range.buckets, series });
    },
  ],
  [
    'GET',
    'issues/:id/stats',
    async (call) => {
      const issue = await findIssue(call);
      const range = parseRange(call.query);
      const { fromHour, bucketHours, buckets } = range;
      const rows = await call.config.storage.getIssueTrends([issue.id], fromHour, bucketHours);
      return json({ ...rangeView(range), data: fill(buckets, rows) });
    },
  ],
  [
    'GET',
    'projects/:id/facets',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'viewer');
      const { storage } = call.config;
      const [facets, statuses] = await Promise.all([
        storage.listFacets(id),
        storage.countByStatus([id]),
      ]);
      return json({
        ...facets,
        statusCounts: Object.fromEntries(statuses.map(({ status, count }) => [status, count])),
      });
    },
  ],
  [
    'GET',
    'health',
    async ({ config, who }) => {
      const { limits, queue, storage } = config;
      const now = Date.now();
      const [projects, ownLimits, usage, failures, maintenance, databaseBytes] = await Promise.all([
        storage.listProjects(who.projects),
        storage.listProjectLimits(),
        storage.listUsage(Math.floor(now / DAY_MS)),
        storage.listFailures(Math.floor(now / HOUR_MS) - 7 * 24),
        storage.getMeta(LAST_MAINTENANCE),
        storage.getDatabaseSize?.() ?? null,
      ]);
      return json({
        usesQueue: queue !== undefined,
        lastMaintenance: maintenance === null ? null : (JSON.parse(maintenance) as unknown),
        failures: failures.map(({ hour, count }) => ({
          from: new Date(hour * HOUR_MS).toISOString(),
          count,
        })),
        database: {
          bytes: databaseBytes,
          maxBytes: limits.maxDatabaseBytes,
          whenFull: limits.whenFull ?? null,
        },
        projects: projects.map(({ id, name }) => {
          const today = usage.find((row) => row.projectId === id);
          return {
            id,
            name,
            maxEventsPerDay:
              ownLimits.find((row) => row.projectId === id)?.maxEventsPerDay ??
              limits.maxEventsPerDay,
            sampled: today?.sampled ?? 0,
            stored: today?.stored ?? 0,
            repeated: today?.repeated ?? 0,
            dropped: today?.dropped ?? 0,
          };
        }),
      });
    },
  ],
];
