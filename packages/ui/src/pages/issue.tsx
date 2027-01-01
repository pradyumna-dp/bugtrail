import { useEffect, useState } from 'react';
import type { ErrorEvent, IssueDetail, IssueStats, Page, Project, StatusChange } from '../api';
import { call, get, post } from '../api';
import {
  Banner,
  Card,
  EmptyState,
  EventsChart,
  findStatus,
  formatNumber,
  Icon,
  IconButton,
  IssueHeader,
  KeyValueList,
  LoadingCard,
  platformName,
  StackTrace,
  StatTile,
  StatusChip,
  StatusHistory,
  StatusMenu,
  Tag,
} from '../components';
import { useAction, useGet } from '../hooks';
import { href } from '../router';
import { useNotify, useSession } from '../session';
import { exactTime, slotLabels, timeAgo } from '../time';
import { useStatuses } from './issues';

const SHOWN_RELEASES = 8;

export function IssuePage({ project, issueId }: { project: Project; issueId: string }) {
  const notify = useNotify();
  const { reloadProjects } = useSession();
  const statuses = useStatuses(project.id);
  const issue = useGet<IssueDetail>(`issues/${issueId}`);
  const history = useGet<{ items: StatusChange[] }>(`issues/${issueId}/history`);
  const stats = useGet<IssueStats>(`issues/${issueId}/stats?days=14`);
  const canChange = project.role !== 'viewer';

  function refresh() {
    issue.reload();
    history.reload();
    reloadProjects();
  }
  async function undo(change: { id: string }) {
    try {
      await call('DELETE', `issues/${issueId}/history/${change.id}`);
    } catch (error) {
      notify((error as Error).message);
    }
    refresh();
  }
  async function changeStatus(status: string) {
    issue.update((data) => ({ ...data, status }));
    try {
      const { changed } = await post<{ changed: { changeId: string }[] }>(
        `projects/${project.id}/issues/status`,
        { issueIds: [issueId], status },
      );
      const [made] = changed;
      if (made) {
        notify(`Issue set to ${findStatus(statuses, status).label}`, {
          label: 'Undo',
          run: () => undo({ id: made.changeId }),
        });
      }
    } catch (error) {
      notify((error as Error).message);
    }
    refresh();
  }

  const back = (
    <nav className="app-crumbs" aria-label="Back">
      <a href={href(['p', project.id, 'issues'])}>
        <Icon name="arrow-left" size={15} />
        Issues
      </a>
    </nav>
  );
  if (issue.error) {
    return (
      <>
        {back}
        <div className="bt-card">
          <EmptyState icon="circle-alert" title="This issue cannot be shown">
            {issue.error.status === 404
              ? 'It does not exist, or it was deleted because it is long past.'
              : issue.error.message}
          </EmptyState>
        </div>
      </>
    );
  }
  if (!issue.data) {
    return (
      <>
        {back}
        <LoadingCard />
        <LoadingCard lines={8} />
      </>
    );
  }

  const { data } = issue;
  const recent = stats.data?.data.reduce((sum, count) => sum + count, 0) ?? 0;
  return (
    <>
      {back}
      <IssueHeader
        type={data.type}
        message={data.message}
        location={data.culprit}
        platform={data.platform}
      >
        {canChange ? (
          <StatusMenu
            align="right"
            statuses={statuses}
            current={data.status}
            onChange={changeStatus}
          />
        ) : (
          <StatusChip status={findStatus(statuses, data.status)} />
        )}
      </IssueHeader>
      {data.status === 'regressed' && (
        <Banner tone="danger" title="This issue came back after it was resolved">
          {history.data?.items[0]?.note}
        </Banner>
      )}
      <div className="app-split">
        <div>
          <div className="bt-card">
            <div className="app-metrics">
              <StatTile
                icon="zap"
                label="Events"
                value={data.eventCount}
                note={`${formatNumber(recent)} in the last 14 days`}
              />
              {data.userCount > 0 && (
                <StatTile
                  icon="users"
                  label="Users affected"
                  value={data.userCount}
                  note="By user ID, or else by install ID"
                />
              )}
              <StatTile
                icon="clock"
                label="Last seen"
                value={timeAgo(data.lastSeen)}
                note={exactTime(data.lastSeen)}
              />
              <StatTile
                icon="calendar"
                label="First seen"
                value={timeAgo(data.firstSeen)}
                note={exactTime(data.firstSeen)}
              />
            </div>
            {stats.data && (
              <div className="bt-cardbody">
                <EventsChart
                  title="Last 14 days"
                  {...slotLabels(stats.data.from, stats.data.bucketHours, stats.data.data.length)}
                  series={[{ name: 'Events', data: stats.data.data }]}
                  tickEvery={6}
                  height={130}
                />
              </div>
            )}
          </div>
          <Occurrences issueId={issueId} message={data.message} />
        </div>
        <aside aria-label="About this issue">
          <Card title="Releases">
            <div className="app-stack">
              <KeyValueList
                items={[
                  { label: 'First', value: data.firstRelease, mono: true },
                  { label: 'Latest', value: data.lastRelease, mono: true },
                ]}
              />
              {data.releases.length > 2 && (
                <div className="app-tags">
                  {data.releases.slice(0, SHOWN_RELEASES).map((release) => (
                    <Tag key={release} value={release} />
                  ))}
                  {data.releases.length > SHOWN_RELEASES && (
                    <Tag value={`${data.releases.length - SHOWN_RELEASES} more`} />
                  )}
                </div>
              )}
            </div>
          </Card>
          {data.environments.length > 0 && (
            <Card title="Environments">
              <div className="app-tags">
                {data.environments.map((environment) => (
                  <Tag key={environment} value={environment} />
                ))}
              </div>
            </Card>
          )}
          <Card title="Status history">
            {history.data?.items.length ? (
              <StatusHistory
                changes={history.data.items}
                statuses={statuses}
                formatTime={exactTime}
                onUndo={canChange ? undo : undefined}
              />
            ) : (
              <span className="bt-muted">Open since it was first seen.</span>
            )}
          </Card>
        </aside>
      </div>
    </>
  );
}

/** One event at a time, from the newest to the oldest. */
function Occurrences({ issueId, message }: { issueId: string; message: string }) {
  const path = `issues/${issueId}/events?limit=20`;
  const events = useGet<Page<ErrorEvent>>(path);
  const more = useAction();
  const [index, setIndex] = useState(0);
  // Another issue starts at its newest event.
  useEffect(() => setIndex(0), [issueId]);

  if (!events.data) return <LoadingCard lines={8} />;
  const { items, nextCursor } = events.data;
  const event = items[index];
  if (!event) {
    return (
      <div className="bt-card">
        <EmptyState title="No events are kept for this issue">
          Its events are past the retention period. The counts above still include them.
        </EmptyState>
      </div>
    );
  }

  async function older() {
    if (index + 1 >= items.length) {
      const loaded = await more.run(async () => {
        const next = await get<Page<ErrorEvent>>(
          `${path}&cursor=${encodeURIComponent(nextCursor ?? '')}`,
        );
        events.update((page) => ({ ...next, items: [...page.items, ...next.items] }));
      });
      if (!loaded) return;
    }
    setIndex(index + 1);
  }

  const context = event.context ?? {};
  const { url, userAgent, ...rest } = context;
  const tags = Object.entries(event.tags ?? {});
  return (
    <>
      <div className="app-eventnav">
        <div>
          <b>{index === 0 ? 'Latest event' : `Event ${index + 1}, newest first`}</b>
          <span className="bt-muted">{exactTime(event.occurredAt)}</span>
        </div>
        <div>
          <IconButton
            icon="arrow-up"
            label="Newer event"
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
          />
          <IconButton
            icon="arrow-down"
            label="Older event"
            disabled={more.busy || (index + 1 >= items.length && !nextCursor)}
            onClick={older}
          />
        </div>
      </div>
      {event.error.message !== message && <p className="app-message">{event.error.message}</p>}
      <StackTrace frames={event.error.frames ?? []} />
      <div className="app-columns">
        {Object.keys(context).length > 0 && (
          <Card title="Where it happened">
            <KeyValueList
              items={[
                ...(url === undefined ? [] : [{ label: 'Page', value: String(url), mono: true }]),
                ...(userAgent === undefined
                  ? []
                  : [{ label: 'Browser', value: String(userAgent) }]),
                ...Object.entries(rest).map(([label, value]) => ({ label, value: String(value) })),
              ]}
            />
          </Card>
        )}
        <Card title="Details">
          <KeyValueList
            items={[
              { label: 'Platform', value: platformName(event.platform) },
              { label: 'Release', value: event.release, mono: true },
              { label: 'Environment', value: event.environment },
              { label: 'User', value: event.userId ?? event.installId, mono: true },
              { label: 'IP address', value: event.ip, mono: true },
              { label: 'Trace', value: event.traceId, mono: true },
              { label: 'Received', value: exactTime(event.receivedAt) },
              { label: 'Event ID', value: event.id, mono: true },
            ]}
          />
          {tags.length > 0 && (
            <div className="app-tags app-kvtags">
              {tags.map(([name, value]) => (
                <Tag key={name} name={name} value={value} />
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
