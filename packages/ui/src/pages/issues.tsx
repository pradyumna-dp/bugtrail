import { useEffect, useState } from 'react';
import type { Facets, Issue, IssueSort, Key, Page, Project, ProjectStats, Status } from '../api';
import { call, canIngest, get, post } from '../api';
import {
  Button,
  type Density,
  EmptyState,
  EventsChart,
  FilterBar,
  findStatus,
  formatNumber,
  IssueList,
  LoadingCard,
  PageHeader,
  platformName,
  SegmentedControl,
  Select,
  StatTile,
  Tabs,
  WaitingState,
} from '../components';
import { useAction, useGet, useSaved, useSettled } from '../hooks';
import { href, navigate, useLocation } from '../router';
import { useNotify, useSession } from '../session';
import { slotLabels, timeAgo } from '../time';

type View = 'active' | 'resolved' | 'ignored' | 'all';
const FILTERS = ['platform', 'release', 'environment'] as const;
const RANGES = [
  { value: '1', label: '24 h' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
] as const;
const DAYS = RANGES.map((range) => range.value);
const TICKS: Record<(typeof DAYS)[number], number> = { 1: 4, 7: 4, 30: 5, 90: 5 };

/** Undoes changes made a moment ago; a change someone else built on stays. */
export const undoChanges = (changed: readonly { issueId: string; changeId: string }[]) =>
  Promise.all(
    changed.map(({ issueId, changeId }) => call('DELETE', `issues/${issueId}/history/${changeId}`)),
  );

export function useStatuses(projectId: string): readonly Status[] {
  return useGet<{ items: Status[] }>(`projects/${projectId}/statuses`).data?.items ?? [];
}

export function VolumeChart(props: { title: string; stats: ProjectStats; tickEvery: number }) {
  const { stats } = props;
  // Few enough to tell apart; the rest share one colour.
  const shown = stats.series.length > 5 ? stats.series.slice(0, 4) : stats.series;
  const rest = stats.series.slice(shown.length);
  const series = shown.map(({ platform, data }) => ({ name: platformName(platform), data }));
  if (rest.length > 0) {
    const sum = Array.from({ length: stats.buckets }, (_, i) =>
      rest.reduce((total, { data }) => total + (data[i] ?? 0), 0),
    );
    series.push({ name: 'Other', data: sum });
  }
  return (
    <EventsChart
      title={props.title}
      {...slotLabels(stats.from, stats.bucketHours, stats.buckets)}
      series={series.length > 0 ? series : [{ name: 'Events', data: [] }]}
      tickEvery={props.tickEvery}
      height={170}
    />
  );
}

export function IssuesPage({ project }: { project: Project }) {
  const { query } = useLocation();
  const { reloadProjects } = useSession();
  const notify = useNotify();
  const statuses = useStatuses(project.id);
  const [density, setDensity] = useSaved<Density>(
    'density',
    ['comfortable', 'compact'],
    'comfortable',
  );
  const [days, setDays] = useSaved('range', DAYS, '7');

  const view = (query.get('view') ?? 'active') as View;
  const sort: IssueSort = query.get('sort') === 'eventCount' ? 'eventCount' : 'lastSeen';
  const [text, setText] = useState(query.get('text') ?? '');
  const settled = useSettled(text);

  /** Filters are part of the address, so a filtered list can be shared. */
  function setQuery(changes: Record<string, string | null>) {
    const next = new URLSearchParams(query);
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    navigate(href(['p', project.id, 'issues'], next), { replace: true });
  }
  // Only typing should change the address.
  useEffect(() => {
    if (settled !== (query.get('text') ?? '')) setQuery({ text: settled });
  }, [settled]);

  const request = new URLSearchParams({ sort });
  if (settled) request.set('text', settled);
  for (const name of FILTERS) {
    const value = query.get(name);
    if (value) request.set(name, value);
  }
  if (view === 'active') {
    for (const status of statuses) {
      if (status.id !== 'resolved' && status.id !== 'ignored') request.append('status', status.id);
    }
  } else if (view !== 'all') request.set('status', view);

  const path = statuses.length > 0 ? `projects/${project.id}/issues?${request}` : null;
  const list = useGet<Page<Issue>>(path);
  const facets = useGet<Facets>(`projects/${project.id}/facets`);
  const stats = useGet<ProjectStats>(`projects/${project.id}/stats?days=${days}`);
  const more = useAction();
  const [selected, setSelected] = useState<string[]>([]);
  // Another list has other rows to select.
  useEffect(() => setSelected([]), [path]);

  function refresh() {
    list.reload();
    facets.reload();
    reloadProjects();
  }

  async function changeStatus(ids: string[], status: string) {
    const { label } = findStatus(statuses, status);
    list.update((page) => ({
      ...page,
      items: page.items.map((issue) => (ids.includes(issue.id) ? { ...issue, status } : issue)),
    }));
    setSelected([]);
    try {
      const { changed } = await post<{ changed: { issueId: string; changeId: string }[] }>(
        `projects/${project.id}/issues/status`,
        { issueIds: ids, status },
      );
      const what = changed.length === 1 ? 'Issue' : `${changed.length} issues`;
      notify(`${what} set to ${label}`, {
        label: 'Undo',
        run: () =>
          undoChanges(changed)
            .catch((error: Error) => notify(error.message))
            .finally(refresh),
      });
    } catch (error) {
      notify((error as Error).message);
    }
    refresh();
  }

  const loadMore = () =>
    more.run(async () => {
      const cursor = list.data?.nextCursor;
      const next = await get<Page<Issue>>(`${path}&cursor=${encodeURIComponent(cursor ?? '')}`);
      list.update((page) => ({ ...next, items: [...page.items, ...next.items] }));
    });

  const counts = facets.data?.statusCounts;
  const total = counts && Object.values(counts).reduce((sum, count) => sum + count, 0);
  const active =
    total !== undefined && counts
      ? total - (counts.resolved ?? 0) - (counts.ignored ?? 0)
      : undefined;
  const filters = FILTERS.flatMap((name) => {
    const value = query.get(name);
    if (!value) return [];
    const shown = name === 'platform' ? platformName(value) : value;
    return [{ name, value: shown, onRemove: () => setQuery({ [name]: null }) }];
  });
  const clear = () => {
    setText('');
    setQuery({ platform: null, release: null, environment: null, text: null });
  };
  const select = (name: (typeof FILTERS)[number], label: string, values: readonly string[]) =>
    values.length > 0 && (
      <Select
        aria-label={label}
        value={query.get(name) ?? ''}
        onChange={(event) => setQuery({ [name]: event.target.value })}
        options={[
          { value: '', label },
          ...values.map((value) => ({
            value,
            label: name === 'platform' ? platformName(value) : value,
          })),
        ]}
      />
    );

  if (total === 0) return <NoEvents project={project} onEvent={refresh} />;

  return (
    <>
      <PageHeader title="Issues" note={`Errors from ${project.name}, grouped by cause`}>
        <SegmentedControl label="Chart range" value={days} onChange={setDays} options={RANGES} />
      </PageHeader>
      {stats.data ? (
        <div className="bt-card">
          <div className="app-metrics">
            <StatTile
              icon="zap"
              label="Events"
              value={stats.data.series.flatMap(({ data }) => data).reduce((sum, n) => sum + n, 0)}
              note={days === '1' ? 'In the last 24 hours' : `In the last ${days} days`}
            />
            <StatTile
              icon="circle-alert"
              label="Active issues"
              value={active ?? '–'}
              note={total === undefined ? undefined : `Of ${formatNumber(total)} in all`}
            />
            <StatTile
              icon="undo-2"
              label="Came back"
              value={counts ? (counts.regressed ?? 0) : '–'}
              note="Resolved, then seen again"
            />
            <StatTile
              icon="calendar"
              label="Today"
              value={project.eventsToday}
              note={
                project.droppedToday > 0
                  ? `${formatNumber(project.droppedToday)} more were dropped`
                  : `${formatNumber(project.repeatedToday)} were repeats`
              }
            />
          </div>
          <div className="bt-cardbody">
            <VolumeChart title="Events over time" stats={stats.data} tickEvery={TICKS[days]} />
          </div>
        </div>
      ) : (
        <LoadingCard lines={9} />
      )}
      <div className="app-toolbar">
        <Tabs<View>
          label="Issues shown"
          value={view}
          onChange={(id) => setQuery({ view: id === 'active' ? null : id })}
          tabs={[
            { id: 'active', label: 'Active', count: active },
            { id: 'resolved', label: 'Resolved', count: counts && (counts.resolved ?? 0) },
            { id: 'ignored', label: 'Ignored', count: counts && (counts.ignored ?? 0) },
            { id: 'all', label: 'All', count: total },
          ]}
        />
        <SegmentedControl
          label="Row height"
          value={density}
          onChange={setDensity}
          options={[
            { value: 'comfortable', label: 'Comfortable rows', icon: 'rows-2', iconOnly: true },
            { value: 'compact', label: 'Compact rows', icon: 'rows-4', iconOnly: true },
          ]}
        />
      </div>
      <FilterBar query={text} onQuery={setText} filters={filters} onClear={clear}>
        {select('platform', 'All platforms', stats.data?.series.map((s) => s.platform) ?? [])}
        {select('release', 'All releases', facets.data?.releases ?? [])}
        {select('environment', 'All environments', facets.data?.environments ?? [])}
      </FilterBar>
      <IssueList
        issues={list.data?.items ?? []}
        statuses={statuses}
        state={list.error ? 'error' : list.data ? 'ready' : 'loading'}
        density={density}
        sort={sort}
        onSort={(key) => setQuery({ sort: key === 'lastSeen' ? null : key })}
        selected={selected}
        onSelect={setSelected}
        hrefOf={(issue) => href(['p', project.id, 'issues', issue.id])}
        formatTime={timeAgo}
        onStatusChange={project.role === 'viewer' ? undefined : changeStatus}
        onRetry={refresh}
        empty={
          filters.length > 0 || settled ? (
            <EmptyState
              title="No issues match these filters"
              action={<Button onClick={clear}>Clear filters</Button>}
            />
          ) : (
            <EmptyState icon="circle-check" title="Nothing here">
              {view === 'active'
                ? 'Every issue is resolved or ignored.'
                : 'No issue has this status.'}
            </EmptyState>
          )
        }
      />
      {list.data?.nextCursor && (
        <div className="app-center">
          <Button busy={more.busy} onClick={loadMore}>
            Load more
          </Button>
        </div>
      )}
    </>
  );
}

const CHECK_MS = 5000;

/** Before the first error. It leaves by itself once that arrives. */
function NoEvents({ project, onEvent }: { project: Project; onEvent: () => void }) {
  const isAdmin = project.role === 'admin';
  const keys = useGet<{ items: Key[] }>(isAdmin ? `projects/${project.id}/keys` : null);
  const issues = useGet<{ items: unknown[] }>(`projects/${project.id}/issues?limit=1`, {
    everyMs: CHECK_MS,
  });
  const received = issues.data !== null && issues.data.items.length > 0;
  useEffect(() => {
    if (received) onEvent();
  }, [received]);

  const isConnected = keys.data?.items.some(canIngest);
  const setUp = href(['p', project.id, 'setup']);
  return (
    <>
      <PageHeader title="Issues" note={`Errors from ${project.name}, grouped by cause`} />
      {isAdmin && !keys.data && !keys.error ? (
        <LoadingCard />
      ) : isConnected ? (
        <div className="bt-card">
          <WaitingState
            title={`Waiting for the first error from ${project.name}`}
            action={<Button onClick={() => navigate(setUp)}>Show the setup code</Button>}
          >
            The key is ready. Once your app sends an error, it shows up here by itself.
          </WaitingState>
        </div>
      ) : (
        <div className="bt-card">
          <EmptyState
            title={`${project.name} has not sent an error yet`}
            action={
              isAdmin && (
                <Button variant="primary" onClick={() => navigate(setUp)}>
                  Connect an app
                </Button>
              )
            }
          >
            {isAdmin
              ? 'Add Bugtrail to your app and trigger an error to see it here.'
              : 'Ask an admin of this project to connect an app.'}
          </EmptyState>
        </div>
      )}
    </>
  );
}
