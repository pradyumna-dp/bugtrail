import {
  type ButtonHTMLAttributes,
  cloneElement,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { ICONS, type IconName, WORDMARK } from './icons';

export const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

const numbers = new Intl.NumberFormat('en-US');
export const formatNumber = (value: number) => numbers.format(value);

const TRAILS =
  'M3.5 5H5C11 5 10.5 16 16 16C21.5 16 21 5 27 5H28.5M3.5 27H5C11 27 10.5 16 16 16C21.5 16 21 27 27 27H28.5M3 16H29';

export function Logo({
  variant = 'full',
  size = 24,
}: {
  variant?: 'full' | 'symbol';
  size?: number;
}) {
  const width = variant === 'full' ? 146.1 : 32;
  return (
    <svg
      className="bt-logo"
      viewBox={`0 0 ${width} 32`}
      height={size}
      width={(size * width) / 32}
      role="img"
      aria-label="Bugtrail"
    >
      <path d={TRAILS} fill="none" stroke="var(--ink)" strokeWidth={4} strokeLinecap="round" />
      <circle cx="16" cy="16" r="6" fill="var(--brand)" />
      {variant === 'full' && <path d={WORDMARK} fill="var(--ink)" />}
    </svg>
  );
}

const AVATAR_COLORS = ['spare-2', 'spare-1', 'spare-3', 'progress', 'regressed', 'resolved'];

/** The first letter of a name. The same `id` always gets the same colour. */
export function Avatar(props: { name: string; id: string; round?: boolean; size?: 'md' | 'lg' }) {
  const { name } = props;
  const sum = [...props.id].reduce(
    (total, letter) => (total * 31 + (letter.codePointAt(0) ?? 0)) % 9973,
    7,
  );
  const color = `--status-${AVATAR_COLORS[sum % AVATAR_COLORS.length]}`;
  return (
    <span
      aria-hidden="true"
      className={cx(
        'bt-avatar',
        props.round && 'bt-avatar-round',
        props.size === 'lg' && 'bt-avatar-lg',
      )}
      style={{ color: `var(${color})`, background: `var(${color}-tint)` }}
    >
      {[...name.trim()][0] ?? '?'}
    </span>
  );
}

export function Icon({
  name,
  size = 16,
  label,
}: {
  name: IconName;
  size?: number;
  label?: string;
}) {
  return (
    <svg
      className="bt-icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  icon?: IconName;
  busy?: boolean;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  busy = false,
  disabled,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx('bt-btn', `bt-btn-${variant}`, size === 'sm' && 'bt-btn-sm')}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <span className="bt-spin" aria-hidden="true" /> : icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName;
  label: string;
}

export function IconButton({ icon, label, ...rest }: IconButtonProps) {
  return (
    <button type="button" className="bt-iconbtn" aria-label={label} title={label} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

export interface Option<T extends string = string> {
  value: T;
  label: string;
  icon?: IconName;
  iconOnly?: boolean;
}

export function SegmentedControl<T extends string>(props: {
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="bt-seg">
      <legend className="bt-sr">{props.label}</legend>
      {props.options.map((option) => (
        <label key={option.value} title={option.label}>
          <input
            type="radio"
            name={name}
            checked={option.value === props.value}
            onChange={() => props.onChange(option.value)}
            aria-label={option.label}
          />
          <span>
            {option.icon && <Icon name={option.icon} />}
            {!option.iconOnly && option.label}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function Field(props: {
  label: string;
  help?: string;
  error?: string | undefined;
  /** One Input or Select. */
  children: ReactElement<{ id?: string }>;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = props.error ?? props.help;
  return (
    <div className="bt-field">
      <label htmlFor={id}>{props.label}</label>
      {cloneElement(props.children as ReactElement<Record<string, unknown>>, {
        id,
        'aria-describedby': note ? noteId : undefined,
        'aria-invalid': props.error ? true : undefined,
      })}
      {note && (
        <p id={noteId} className={props.error ? 'bt-err' : undefined}>
          {props.error && <Icon name="circle-alert" size={14} />}
          {note}
        </p>
      )}
    </div>
  );
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  icon?: IconName;
  mono?: boolean;
}

export function Input({ icon, mono, ...rest }: InputProps) {
  const input = (
    <input className={cx('bt-input', mono && 'bt-mono', icon && 'bt-has-icon')} {...rest} />
  );
  if (!icon) return input;
  return (
    <span className="bt-inwrap">
      <Icon name={icon} />
      {input}
    </span>
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options: readonly Option[];
}

/** A password box with a button to check what was typed. */
export function PasswordInput(props: Omit<InputProps, 'type' | 'icon'>) {
  const [shown, setShown] = useState(false);
  return (
    <span className="bt-inwrap bt-password">
      <Input
        {...props}
        type={shown ? 'text' : 'password'}
        autoCapitalize="none"
        spellCheck={false}
      />
      <IconButton
        icon={shown ? 'eye-off' : 'eye'}
        label={shown ? 'Hide password' : 'Show password'}
        onClick={() => setShown(!shown)}
      />
    </span>
  );
}

export function Select({ options, ...rest }: SelectProps) {
  return (
    <span className="bt-inwrap bt-select">
      <select className="bt-input" {...rest}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <Icon name="chevron-down" />
    </span>
  );
}

interface CheckboxProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Read out only; nothing is shown beside the box. */
  label: string;
  indeterminate?: boolean;
}

export function Checkbox({ label, indeterminate = false, ...rest }: CheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label className="bt-check">
      <input ref={ref} type="checkbox" aria-label={label} {...rest} />
      <i aria-hidden="true">{indeterminate ? <b /> : <Icon name="check" size={12} />}</i>
    </label>
  );
}

/** Copies text, and says so for a moment. */
export function useCopy(text: string) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }
  return { copied, copy };
}

export function CopyButton({ text }: { text: string }) {
  const { copied, copy } = useCopy(text);
  return (
    <Button size="sm" icon={copied ? 'check' : 'copy'} onClick={() => copy().catch(() => {})}>
      {copied ? 'Copied' : 'Copy key'}
    </Button>
  );
}

export function CopyField(props: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!props.secret);
  const { copied, copy } = useCopy(props.value);
  const id = useId();
  return (
    <div className="bt-field">
      <label htmlFor={id}>{props.label}</label>
      <div className="bt-copy">
        <input
          id={id}
          readOnly
          className="bt-input bt-mono"
          value={shown ? props.value : props.value.slice(0, 8) + '•'.repeat(18)}
        />
        {props.secret && (
          <IconButton
            icon={shown ? 'eye-off' : 'eye'}
            label={shown ? 'Hide key' : 'Show key'}
            onClick={() => setShown(!shown)}
          />
        )}
        <Button icon={copied ? 'check' : 'copy'} onClick={() => copy().catch(() => setShown(true))}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}

export function CodeBlock({ code, label }: { code: string; label: string }) {
  const { copied, copy } = useCopy(code);
  return (
    <div className="bt-code">
      <div>
        <span>{label}</span>
        <Button
          size="sm"
          variant="ghost"
          icon={copied ? 'check' : 'copy'}
          onClick={() => copy().catch(() => {})}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function Card(props: {
  title?: string;
  action?: ReactNode;
  /** Content reaches the edges, such as a table. */
  flush?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={cx('bt-card', props.flush && 'bt-flush')}>
      {(props.title || props.action) && (
        <header>
          <h2>{props.title}</h2>
          {props.action}
        </header>
      )}
      <div className="bt-cardbody">{props.children}</div>
    </section>
  );
}

export function PageHeader(props: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <header className="bt-pagehead">
      <div>
        <h1>{props.title}</h1>
        {props.note && <p>{props.note}</p>}
      </div>
      {props.children && <div className="bt-headact">{props.children}</div>}
    </header>
  );
}

export function Tabs<T extends string>(props: {
  label: string;
  tabs: readonly { id: T; label: string; count?: number | undefined }[];
  value: T;
  onChange: (id: T) => void;
}) {
  const { tabs, value, onChange } = props;
  return (
    <div
      role="tablist"
      aria-label={props.label}
      className="bt-tabs"
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const current = tabs.findIndex((tab) => tab.id === value);
        const next = (current + step + tabs.length) % tabs.length;
        const tab = tabs[next];
        if (tab) onChange(tab.id);
        (event.currentTarget.children[next] as HTMLElement | undefined)?.focus();
      }}
    >
      {tabs.map((tab) => (
        <button
          type="button"
          role="tab"
          key={tab.id}
          aria-selected={tab.id === value}
          tabIndex={tab.id === value ? 0 : -1}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {tab.count !== undefined && <span>{formatNumber(tab.count)}</span>}
        </button>
      ))}
    </div>
  );
}
