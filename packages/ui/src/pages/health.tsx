import type { CSSProperties } from 'react';
import type { Health } from '../api';
import {
  Banner,
  Card,
  EmptyState,
  formatNumber,
  LoadingCard,
  PageHeader,
  platformName,
  StatTile,
  UsageMeter,
} from '../components';
import { useGet } from '../hooks';
import { exactTime, timeAgo } from '../time';

const REFRESH_MS = 30_000;
/** The cleanup runs every hour; this leaves room for one missed run. */
const CLEANUP_LATE_MS = 3 * 3_600_000;
const DATABASE_WARNING = 0.8;
/** Where bugtrail-core starts to delete or refuse. */
const DATABASE_FULL = 0.9;

/** In powers of ten, as Cloudflare counts D1's limits. */
function formatSize(bytes: number) {
  if (bytes >= 1e9) return `${formatNumber(Math.round(bytes / 1e8) / 10)} GB`;
  if (bytes >= 1e6) return `${formatNumber(Math.round(bytes / 1e5) / 10)} MB`;
  return `${formatNumber(Math.ceil(bytes / 1e3))} KB`;
}

export function HealthPage() {
  const { data, error } = useGet<Health>('health', { everyMs: REFRESH_MS });
  if (error) {
    return (
      <>
        <PageHeader title="Health" />
        <Banner tone="danger" title="Bugtrail cannot reach its database">
          {error.message}
        </Banner>
      </>
    );
  }
  if (!data) {
    return (
      <>
        <PageHeader title="Health" />
        <LoadingCard />
      </>
    );
  }

  const sum = (pick: (project: Health['projects'][number]) => number) =>
    data.projects.reduce((total, project) => total + pick(project), 0);
  const lost = data.failures.reduce((total, { count }) => total + count, 0);
  const latest = data.failures.at(-1);
  const cleanup = data.lastMaintenance;
  const cleanupIsLate =
    cleanup !== null && Date.now() - new Date(cleanup.at).getTime() > CLEANUP_LATE_MS;

  const { bytes, maxBytes, whenFull } = data.database;
  const extra = data.databases ?? [];
  const silent = extra.filter(({ works }) => !works);
  const sizeProblem = [data.database, ...extra].some((database) => spaceOf(database).isProblem);

  const gaveUp = data.projects.filter((project) => project.lost.length > 0);

  const unheard = data.projects.filter((project) => project.failingAlerts > 0);
  const hasProblem =
    unheard.length > 0 ||
    lost > 0 ||
    gaveUp.length > 0 ||
    cleanupIsLate ||
    sizeProblem ||
    silent.length > 0;

  return (
    <>
      <PageHeader title="Health" note="Whether Bugtrail itself works as it should" />
      <div className="bt-card">
        <div
          className="app-pulse"
          style={{ '--t': `var(--${hasProblem ? 'warning' : 'success'})` } as CSSProperties}
        >
          <i aria-hidden="true" />
          <div>
            <h2>{hasProblem ? 'Something needs a look' : 'No problems found'}</h2>
            <p>Checked just now, and again every {REFRESH_MS / 1000} seconds.</p>
          </div>
        </div>
      </div>
      {silent.map(({ name }) => {
        const affected = data.projects.filter(({ database }) => database === name);
        return (
          <Banner key={name} tone="danger" title={`The database “${name}” does not answer`}>
            {affected.length > 0
              ? `New errors of ${affected.map((p) => p.name).join(', ')} are not stored there now. `
              : 'No project that you can see uses it. '}
            Other projects are not affected. The reason is in the log of your Worker, and a new
            version may need: bugtrail deploy.
          </Banner>
        );
      })}
      {lost > 0 && latest && (
        <Banner
          tone={data.usesQueue ? 'warning' : 'danger'}
          title={
            data.usesQueue
              ? `Storing an event failed ${formatNumber(lost)} times in the last 7 days`
              : `${formatNumber(lost)} events were not saved in the last 7 days`
          }
        >
          The database refused them, most recently in the hour from {exactTime(latest.from)}.
          {data.usesQueue && ' The queue tries each one again for about a day.'}
        </Banner>
      )}
      {unheard.length > 0 && (
        <Banner tone="warning" title="Some alerts did not get through">
          The last alert failed in {unheard.map(({ name }) => name).join(', ')}. See Settings, then
          Alerts, for the reason.
        </Banner>
      )}
      {gaveUp.length > 0 && (
        <Banner tone="warning" title="Some errors never arrived from your apps in the last 7 days">
          {gaveUp
            .map(({ name, lost }) => {
              const parts = lost.map(
                ({ platform, count }) => `${formatNumber(count)} from ${platformName(platform)}`,
              );
              return `${name}: ${parts.join(', ')}. `;
            })
            .join('')}
          The apps gave up after several tries, had too many waiting, or were refused. Look for a
          key that expired, a limit that is too low, or a time when Bugtrail was down.
        </Banner>
      )}
      <SpaceBanner database={data.database} title="The database" />
      {extra.map((database) => (
        <SpaceBanner
          key={database.name}
          database={database}
          title={`The database “${database.name}”`}
        />
      ))}
      {bytes !== null && whenFull === null && bytes / maxBytes < DATABASE_WARNING && (
        <Banner title="Choose what happens when the database is full">
          In bugtrail.config.ts, set limits.whenFull to delete-oldest, which makes room for new
          events, or to refuse, which keeps the stored ones. Until then, nothing is deleted early.
        </Banner>
      )}
      {cleanup === null && (
        <Banner title="The hourly cleanup has not run yet">
          That is normal in the first hour. If this is still here later, check that wrangler.toml
          has a cron trigger; without one, old events are never deleted.
        </Banner>
      )}
      {cleanupIsLate && (
        <Banner tone="warning" title={`The cleanup last ran ${timeAgo(cleanup.at)}`}>
          It should run every hour. Old events stay until it does.
        </Banner>
      )}
      <div className="bt-card">
        <div className="app-metrics">
          <StatTile
            icon="database"
            label={extra.length > 0 ? 'Main database' : 'Database'}
            value={bytes === null ? 'Working' : formatSize(bytes)}
            note={bytes === null ? 'It answers' : `of ${formatSize(maxBytes)}`}
          />
          <StatTile
            icon="zap"
            label="Events today"
            value={sum((p) => p.stored + p.repeated)}
            note={`${formatNumber(sum((p) => p.repeated))} were repeats`}
          />
          <StatTile
            icon="circle-alert"
            label="Dropped today"
            value={sum((p) => p.dropped)}
            note={
              sum((p) => p.sampled) > 0
                ? `Over a limit. ${formatNumber(sum((p) => p.sampled))} more left out by sampling.`
                : 'Over a limit. Approximate.'
            }
          />
          <StatTile
            icon="clock"
            label="Last cleanup"
            value={cleanup ? timeAgo(cleanup.at) : 'Never'}
            note={
              cleanup
                ? `${formatNumber(cleanup.events)} old events deleted${
                    cleanup.forSpace ? `, ${formatNumber(cleanup.forSpace)} of them for space` : ''
                  }`
                : undefined
            }
          />
        </div>
      </div>
      {extra.length > 0 && (
        <Card title="Other databases">
          <ul className="app-list app-limits">
            {extra.map(({ name, works, bytes, maxBytes }) => (
              <li key={name}>
                <b>{name}</b>
                <span>
                  {!works
                    ? 'Does not answer'
                    : bytes === null
                      ? 'Working'
                      : `${formatSize(bytes)} of ${formatSize(maxBytes)}`}
                </span>
                <span className="bt-muted">
                  {data.projects.some(({ database }) => database === name)
                    ? `Used by ${data.projects
                        .filter(({ database }) => database === name)
                        .map((project) => project.name)
                        .join(', ')}`
                    : 'No projects'}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="Daily limits">
        {data.projects.length === 0 ? (
          <EmptyState title="No projects to show" />
        ) : (
          <ul className="app-list app-limits">
            {data.projects.map((project) => (
              <li key={project.id}>
                <b>{project.name}</b>
                <UsageMeter
                  label="New events"
                  used={project.stored}
                  limit={project.maxEventsPerDay}
                />
                <UsageMeter
                  label="Repeats"
                  used={project.repeated}
                  limit={project.maxEventsPerDay}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="bt-muted app-small">
        {data.usesQueue
          ? 'Events pass through a queue. Its backlog and dead letters are in your Cloudflare dashboard, under Queues.'
          : 'Events are stored directly, without a queue. An event is lost if the database fails at that moment.'}{' '}
        Limits start again at midnight UTC.
      </p>
    </>
  );
}

type Space = Health['database'];

function spaceOf({ bytes, maxBytes, whenFull }: Space) {
  const full = bytes === null ? 0 : bytes / maxBytes;
  const isNearlyFull = full >= DATABASE_WARNING;
  return {
    full,
    isNearlyFull,
    // With delete-oldest, staying near the maximum is how it is meant to work.
    isProblem: whenFull === 'delete-oldest' ? full >= 1 : isNearlyFull,
  };
}

function SpaceBanner({ database, title }: { database: Space; title: string }) {
  const { bytes, maxBytes, whenFull } = database;
  const { full, isNearlyFull, isProblem } = spaceOf(database);
  if (bytes === null || !isNearlyFull) return null;
  const refusing = whenFull === 'refuse' && full >= DATABASE_FULL;
  return (
    <Banner
      tone={refusing || full >= 1 ? 'danger' : isProblem ? 'warning' : undefined}
      title={
        refusing
          ? `${title} is full, so new events are refused`
          : `${title} is ${Math.floor(full * 100)}% full`
      }
    >
      It takes {formatSize(bytes)} of {formatSize(maxBytes)}.{' '}
      {whenFull === 'delete-oldest' &&
        'From 90%, the hourly cleanup deletes the oldest events to make room.'}
      {whenFull === 'refuse' && 'From 90%, new events are refused until there is room.'}
      {whenFull === null &&
        'A full database stores no new events. Set limits.whenFull to delete-oldest or refuse.'}{' '}
      To make room, keep events for fewer days with retention.eventDays. If your database can hold
      more, such as D1 on the paid plan, set a higher maxDatabaseBytes.
    </Banner>
  );
}
