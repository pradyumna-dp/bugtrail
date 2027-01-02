import { patiently } from './databases.js';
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

/** How many days back the health page counts events that apps gave up on. */
const LOST_DAYS = 7;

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
      const { databases, limits, onError, queue, storage } = config;
      const now = Date.now();
      const today = Math.floor(now / DAY_MS);
      const [projects, ownLimits, usage, failures, maintenance, databaseBytes, lost, channels] =
        await Promise.all([
          storage.listProjects(who.projects),
          storage.listProjectLimits(),
          storage.listUsage(today),
          storage.listFailures(Math.floor(now / HOUR_MS) - 7 * 24),
          storage.getMeta(LAST_MAINTENANCE),
          storage.getDatabaseSize?.() ?? null,
          storage.listLost(today - LOST_DAYS + 1),
          storage.listAlertChannels('all'),
        ]);
      const [, ...extra] = databases;
      const extraDatabases = await Promise.all(
        extra.map(async ({ name, storage: own, maxDatabaseBytes, whenFull }) => {
          const view = { name, maxBytes: maxDatabaseBytes, whenFull: whenFull ?? null };
          const look = async () => {
            await own.checkSchema();
            return (await own.getDatabaseSize?.()) ?? null;
          };
          try {
            return { ...view, works: true, bytes: await patiently(name ?? '', look()) };
          } catch (error) {
            onError(error);
            // What is wrong with it can hold an address, so that stays in the log.
            return { ...view, works: false, bytes: null };
          }
        }),
      );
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
        /** Those beside the main one. */
        databases: extraDatabases,
        projects: projects.map(({ id, name, database }) => {
          const used = usage.find((row) => row.projectId === id);
          return {
            id,
            name,
            database: database ?? null,
            maxEventsPerDay:
              ownLimits.find((row) => row.projectId === id)?.maxEventsPerDay ??
              limits.maxEventsPerDay,
            sampled: used?.sampled ?? 0,
            stored: used?.stored ?? 0,
            repeated: used?.repeated ?? 0,
            dropped: used?.dropped ?? 0,
            failingAlerts: channels.filter((c) => c.projectId === id && c.lastError !== null)
              .length,
            lost: lost
              .filter((row) => row.projectId === id)
              .map(({ platform, count }) => ({ platform, count })),
          };
        }),
      });
    },
  ],
];
