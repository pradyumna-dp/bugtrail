import type { ReactNode } from 'react';
import type { Status, StatusChange } from '../api';
import { Button, Icon } from './basics';
import { Menu, MenuItem } from './menu';

const ring = <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />;
const SHAPES: Record<string, ReactNode> = {
  open: (
    <>
      {ring}
      <circle cx="6" cy="6" r="1.7" fill="currentColor" />
    </>
  ),
  progress: (
    <>
      {ring}
      <path d="M6 2.8a3.2 3.2 0 0 1 0 6.4z" fill="currentColor" />
    </>
  ),
  resolved: (
    <path
      d="M2 6.5 4.8 9.2 10 3.2"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  ignored: (
    <>
      {ring}
      <path d="M3 9 9 3" stroke="currentColor" strokeWidth="1.5" />
    </>
  ),
  regressed: (
    <path
      d="M4.5 1.8 2 4.3l2.5 2.5M2.3 4.3H7a3 3 0 0 1 0 6H4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  'spare-1': <path d="M6 1.5 10.5 6 6 10.5 1.5 6z" fill="currentColor" />,
  'spare-2': <path d="M2 2h8v8H2z" fill="currentColor" />,
  'spare-3': <path d="M6 1.5 10.8 10H1.2z" fill="currentColor" />,
  'spare-4': <path d="M3.5 1.7h5L11 6l-2.5 4.3h-5L1 6z" fill="currentColor" />,
};

/** A status the project no longer has can still appear in an issue's history. */
export function findStatus(statuses: readonly Status[], id: string): Status {
  const known = statuses.find((status) => status.id === id);
  return (
    known ?? { id, label: 'Deleted status', isBuiltIn: false, style: 'ignored', canBeSet: false }
  );
}

/** `style` is a colour and shape of the design system, such as "open" or "spare-1". */
export function StatusIcon({ style, size = 12 }: { style: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 12 12"
      width={size}
      height={size}
      aria-hidden="true"
      style={{ color: `var(--status-${style})`, flex: 'none' }}
    >
      {SHAPES[style]}
    </svg>
  );
}

export function StatusChip({ status }: { status: Status }) {
  const { style, label } = status;
  return (
    <span
      className="bt-chip"
      style={{ color: `var(--status-${style})`, background: `var(--status-${style}-tint)` }}
    >
      <StatusIcon style={style} />
      {label}
    </span>
  );
}

export function StatusMenu(props: {
  statuses: readonly Status[];
  /** The current status. Without one, the button shows `trigger`. */
  current?: string;
  trigger?: string;
  align?: 'left' | 'right';
  onChange: (status: string) => void;
}) {
  const { current, onChange, statuses } = props;
  return (
    <Menu
      align={props.align}
      className={props.trigger ? 'bt-btn bt-btn-secondary' : 'bt-chipbtn'}
      trigger={
        <>
          {props.trigger ?? <StatusChip status={findStatus(statuses, current ?? 'open')} />}
          <Icon name="chevron-down" size={14} />
        </>
      }
    >
      {statuses
        .filter((status) => status.canBeSet)
        .map((status) => (
          <MenuItem
            key={status.id}
            checked={status.id === current}
            icon={<StatusIcon style={status.style} size={14} />}
            onSelect={() => {
              if (status.id !== current) onChange(status.id);
            }}
          >
            {status.label}
          </MenuItem>
        ))}
    </Menu>
  );
}

export function StatusHistory(props: {
  changes: readonly StatusChange[];
  statuses: readonly Status[];
  formatTime: (time: string) => string;
  /** Left out for people who may not change statuses. */
  onUndo?: ((change: StatusChange) => void) | undefined;
}) {
  const { changes, formatTime, onUndo, statuses } = props;
  return (
    <ol className="bt-hist">
      {changes.map((change, i) => {
        const status = findStatus(statuses, change.to);
        return (
          <li key={change.id}>
            <StatusIcon style={status.style} size={16} />
            <p>
              <b>{change.by ?? 'Bugtrail'}</b> set the status to <b>{status.label}</b>
              <small>
                {formatTime(change.at)}
                {change.note && ` · ${change.note}`}
              </small>
            </p>
            {i === 0 && onUndo && (
              <Button size="sm" icon="undo-2" onClick={() => onUndo(change)}>
                Undo
              </Button>
            )}
          </li>
        );
      })}
    </ol>
  );
}
