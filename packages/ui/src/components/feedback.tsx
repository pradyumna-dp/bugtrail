import { type CSSProperties, type ReactNode, useEffect, useId, useRef } from 'react';
import { Button, Icon } from './basics';
import type { IconName } from './icons';

type Tone = 'info' | 'success' | 'warning' | 'danger';
const TONE_ICONS: Record<Tone, IconName> = {
  info: 'info',
  success: 'circle-check',
  warning: 'circle-alert',
  danger: 'circle-alert',
};

export function Banner(props: {
  tone?: Tone;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const { tone = 'info' } = props;
  const style = { background: `var(--${tone}-tint)`, '--t': `var(--${tone})` } as CSSProperties;
  return (
    <div className="bt-banner" role={tone === 'danger' ? 'alert' : 'status'} style={style}>
      <Icon name={TONE_ICONS[tone]} size={18} />
      <div>
        <b>{props.title}</b>
        {props.children && <p>{props.children}</p>}
      </div>
      {props.action}
    </div>
  );
}

export function Toast(props: {
  children: ReactNode;
  action?: string | undefined;
  onAction?: (() => void) | undefined;
  onDismiss: () => void;
}) {
  return (
    <div className="bt-toast" role="status">
      <span>{props.children}</span>
      {props.action && (
        <button type="button" onClick={props.onAction}>
          {props.action}
        </button>
      )}
      <button type="button" aria-label="Dismiss" onClick={props.onDismiss}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

export function EmptyState(props: {
  icon?: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="bt-empty">
      <Icon name={props.icon ?? 'inbox'} size={24} />
      <h2>{props.title}</h2>
      {props.children && <p>{props.children}</p>}
      {props.action}
    </div>
  );
}

export function Skeleton({ width = '100%', height = 10 }: { width?: string; height?: number }) {
  return <span className="bt-skel" style={{ width, height }} aria-hidden="true" />;
}

/** Grey lines in place of a card that is still loading. */
export function LoadingCard({ lines = 4 }: { lines?: number }) {
  return (
    <div className="bt-card" aria-busy="true">
      <div className="bt-cardbody app-stack">
        {Array.from({ length: lines }, (_, i) => (
          <Skeleton key={i} width={`${90 - ((i * 23) % 50)}%`} />
        ))}
      </div>
    </div>
  );
}

export function WaitingState({ received, onOpen }: { received: boolean; onOpen: () => void }) {
  return (
    <div className="bt-wait" role="status">
      <svg
        viewBox="0 0 32 32"
        width="56"
        height="56"
        aria-hidden="true"
        className={received ? 'bt-got' : undefined}
      >
        <path
          d="M3.5 5H5C11 5 10.5 16 16 16C21.5 16 21 5 27 5H28.5M3.5 27H5C11 27 10.5 16 16 16C21.5 16 21 27 27 27H28.5M3 16H29"
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <circle cx="16" cy="16" r="6" fill="var(--brand)" />
      </svg>
      <h2>{received ? 'First error received' : 'Waiting for your first error'}</h2>
      <p>
        {received
          ? 'Your app is connected to Bugtrail.'
          : 'Run your app and trigger an error. It shows up here within a few seconds.'}
      </p>
      {received && (
        <Button variant="primary" onClick={onOpen}>
          Open the issue
        </Button>
      )}
    </div>
  );
}

export function Dialog(props: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="bt-dialog"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
    >
      <h2 id={id}>{props.title}</h2>
      <div>{props.children}</div>
      <footer>
        <Button onClick={props.onClose}>Cancel</Button>
        <Button
          variant={props.tone ?? 'primary'}
          busy={props.busy ?? false}
          onClick={props.onConfirm}
        >
          {props.confirmLabel}
        </Button>
      </footer>
    </dialog>
  );
}
