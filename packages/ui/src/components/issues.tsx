import { type ReactNode, useState } from 'react';
import type { Frame, Issue, IssueSort, Status } from '../api';
import { frameName, isOwnFrame, shortFile } from '../frames';
import { Button, Checkbox, cx, formatNumber, Icon, SegmentedControl } from './basics';
import { TrendSpark } from './charts';
import { PlatformTag } from './data';
import { EmptyState, Skeleton } from './feedback';
import { findStatus, StatusChip, StatusMenu } from './status';

export type Density = 'comfortable' | 'compact';

const NEW_MS = 24 * 3_600_000;

interface IssueListProps {
  issues: readonly Issue[];
  statuses: readonly Status[];
  state: 'ready' | 'loading' | 'error';
  density: Density;
  sort: IssueSort;
  onSort: (sort: IssueSort) => void;
  selected: readonly string[];
  onSelect: (ids: string[]) => void;
  hrefOf: (issue: Issue) => string;
  formatTime: (time: string) => string;
  /** Left out for people who may not change statuses. */
  onStatusChange?: ((ids: string[], status: string) => void) | undefined;
  onRetry: () => void;
  empty: ReactNode;
}

export function IssueList(props: IssueListProps) {
  const { issues, onSelect, onSort, onStatusChange, selected, sort, state, statuses } = props;
  const ids = issues.map((issue) => issue.id);
  const allSelected = ids.length > 0 && ids.every((id) => selected.includes(id));

  const sortable = (key: IssueSort, label: string) => (
    <span
      role="columnheader"
      className="bt-c-num"
      aria-sort={sort === key ? 'descending' : undefined}
      tabIndex={-1}
    >
      <button type="button" onClick={() => onSort(key)}>
        {sort === key && <Icon name="arrow-down" size={12} />}
        {label}
      </button>
    </span>
  );
  const header = (label: string, className?: string) => (
    <span role="columnheader" className={className} tabIndex={-1}>
      {label}
    </span>
  );

  return (
    <div className="bt-issues-wrap">
      <div
        className={cx('bt-issues', props.density === 'compact' && 'bt-compact')}
        role="table"
        aria-label="Issues"
        aria-busy={state === 'loading' || undefined}
      >
        {selected.length > 0 && onStatusChange ? (
          <div className="bt-bulk">
            <Checkbox
              label="Select all issues"
              checked={allSelected}
              indeterminate={!allSelected}
              onChange={() => onSelect(allSelected ? [] : ids)}
            />
            <b>{selected.length} selected</b>
            <StatusMenu
              trigger="Set status"
              statuses={statuses}
              onChange={(status) => onStatusChange([...selected], status)}
            />
            <Button variant="ghost" onClick={() => onSelect([])}>
              Clear
            </Button>
          </div>
        ) : (
          <div className="bt-ihead" role="row" tabIndex={-1}>
            <span role="columnheader" tabIndex={-1}>
              {onStatusChange && (
                <Checkbox
                  label="Select all issues"
                  checked={false}
                  disabled={ids.length === 0}
                  onChange={() => onSelect(ids)}
                />
              )}
            </span>
            {header('Error')}
            {header('Last 14 days', 'bt-c-trend')}
            {sortable('eventCount', 'Events')}
            {sortable('lastSeen', 'Last seen')}
            {header('Status')}
          </div>
        )}

        {state === 'loading' &&
          [70, 52, 84, 61, 45].map((width) => <LoadingRow key={width} width={width} />)}
        {state === 'error' && (
          <EmptyState
            icon="circle-alert"
            title="Couldn’t load issues"
            action={<Button onClick={props.onRetry}>Try again</Button>}
          >
            Bugtrail couldn’t reach its database. If this continues, open Health.
          </EmptyState>
        )}
        {state === 'ready' && issues.length === 0 && props.empty}
        {state === 'ready' &&
          issues.map((issue) => (
            <div
              className="bt-irow"
              role="row"
              key={issue.id}
              tabIndex={-1}
              aria-selected={selected.includes(issue.id)}
            >
              <span role="cell">
                {onStatusChange && (
                  <Checkbox
                    label={`Select ${issue.type}`}
                    checked={selected.includes(issue.id)}
                    onChange={() =>
                      onSelect(
                        selected.includes(issue.id)
                          ? selected.filter((id) => id !== issue.id)
                          : [...selected, issue.id],
                      )
                    }
                  />
                )}
              </span>
              <span role="cell" className="bt-c-err">
                <a href={props.hrefOf(issue)} title={`${issue.type}: ${issue.message}`}>
                  <b>{issue.type}</b> <span>{issue.message}</span>
                </a>
                <small>
                  {Date.now() - new Date(issue.firstSeen).getTime() < NEW_MS && (
                    <span className="bt-new">New</span>
                  )}
                  {issue.culprit && <code>{issue.culprit}</code>}
                  <PlatformTag platform={issue.platform} />
                </small>
              </span>
              <span role="cell" className="bt-c-trend">
                <TrendSpark
                  data={issue.trend}
                  label={`Events in the last 14 days for ${issue.type}`}
                />
              </span>
              <span role="cell" className="bt-c-num">
                {formatNumber(issue.eventCount)}
                <em> events</em>
                {issue.userCount > 0 && (
                  <small>
                    {formatNumber(issue.userCount)} {issue.userCount === 1 ? 'user' : 'users'}
                  </small>
                )}
              </span>
              <span role="cell" className="bt-c-num bt-c-seen">
                {props.formatTime(issue.lastSeen)}
              </span>
              <span role="cell" className="bt-c-status">
                {onStatusChange ? (
                  <StatusMenu
                    align="right"
                    statuses={statuses}
                    current={issue.status}
                    onChange={(status) => onStatusChange([issue.id], status)}
                  />
                ) : (
                  <StatusChip status={findStatus(statuses, issue.status)} />
                )}
              </span>
            </div>
          ))}
      </div>
    </div>
  );
}

function LoadingRow({ width }: { width: number }) {
  return (
    <div className="bt-irow bt-iskel">
      <span />
      <span>
        <Skeleton width={`${width}%`} />
        <Skeleton width={`${width * 0.6}%`} />
      </span>
      <span className="bt-c-trend">
        <Skeleton />
      </span>
      <Skeleton />
      <Skeleton />
      <Skeleton height={24} />
    </div>
  );
}

export function IssueHeader(props: {
  type: string;
  message: string;
  location: string | null;
  platform: string;
  children: ReactNode;
}) {
  return (
    <header className="bt-ihdr">
      <div>
        <h1>{props.type}</h1>
        <p>{props.message}</p>
        <small>
          {props.location && <code>{props.location}</code>}
          <PlatformTag platform={props.platform} />
        </small>
      </div>
      <div className="bt-ihdract">{props.children}</div>
    </header>
  );
}

const FIRST_FRAMES = 6;

export function StackTrace({ frames }: { frames: readonly Frame[] }) {
  const [view, setView] = useState<'all' | 'own'>('all');
  const [showAll, setShowAll] = useState(false);
  const numbered = frames.map((frame, id) => ({ id, frame, own: isOwnFrame(frame) }));
  const list = view === 'own' ? numbered.filter(({ own }) => own) : numbered;
  const visible = showAll ? list : list.slice(0, FIRST_FRAMES);

  return (
    <section className="bt-stack">
      <header>
        <h2>Stack trace</h2>
        <SegmentedControl
          label="Frames shown"
          value={view}
          onChange={(value) => {
            setView(value);
            setShowAll(false);
          }}
          options={[
            { value: 'all', label: `All frames (${frames.length})` },
            { value: 'own', label: 'Your code' },
          ]}
        />
      </header>
      <ol>
        {visible.map(({ id, frame, own }) => (
          <li key={id} className={own ? 'bt-own' : undefined}>
            <code>
              <b>{frameName(frame)}</b>
              <span title={frame.file}>
                {[frame.file && shortFile(frame.file), frame.line, frame.column]
                  .filter((part) => part !== undefined && part !== '')
                  .join(':')}
              </span>
            </code>
            {own && <em>Your code</em>}
          </li>
        ))}
      </ol>
      {list.length > FIRST_FRAMES && (
        <Button
          variant="ghost"
          icon={showAll ? 'arrow-up' : 'arrow-down'}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll
            ? 'Show fewer frames'
            : list.length === FIRST_FRAMES + 1
              ? 'Show 1 more frame'
              : `Show ${list.length - FIRST_FRAMES} more frames`}
        </Button>
      )}
      {list.length === 0 && (
        <p className="bt-muted">
          {frames.length === 0
            ? 'This error came without a stack trace.'
            : 'None of these frames come from your code.'}
        </p>
      )}
    </section>
  );
}
