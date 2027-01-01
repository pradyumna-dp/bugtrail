import type { ReactNode } from 'react';
import { Button, cx, formatNumber, Icon, Input } from './basics';
import type { IconName } from './icons';

const PLATFORM_NAMES: Record<string, [IconName, string]> = {
  web: ['globe', 'Web'],
  android: ['smartphone', 'Android'],
  ios: ['smartphone', 'iOS'],
  desktop: ['monitor', 'Desktop'],
  node: ['server', 'Node'],
  java: ['server', 'Java'],
  go: ['server', 'Go'],
  rust: ['server', 'Rust'],
  python: ['server', 'Python'],
  dotnet: ['server', '.NET'],
  php: ['server', 'PHP'],
  ruby: ['server', 'Ruby'],
  other: ['server', 'Other'],
};

export const platformName = (platform: string) => PLATFORM_NAMES[platform]?.[1] ?? platform;

export function PlatformTag({ platform }: { platform: string }) {
  return (
    <span className="bt-plat">
      <Icon name={PLATFORM_NAMES[platform]?.[0] ?? 'tag'} size={14} />
      {platformName(platform)}
    </span>
  );
}

export function Tag(props: { name?: string; value: string; onRemove?: () => void }) {
  return (
    <span className="bt-tag">
      {props.name && <em>{props.name}</em>}
      {props.value}
      {props.onRemove && (
        <button
          type="button"
          aria-label={`Remove ${props.name ?? ''} ${props.value}`}
          onClick={props.onRemove}
        >
          <Icon name="x" size={12} />
        </button>
      )}
    </span>
  );
}

export function StatTile(props: {
  label: string;
  icon?: IconName;
  value: number | string;
  note?: ReactNode;
}) {
  return (
    <div className="bt-stat">
      <span>
        {props.icon && <Icon name={props.icon} size={14} />}
        {props.label}
      </span>
      <strong>{typeof props.value === 'number' ? formatNumber(props.value) : props.value}</strong>
      {props.note && <small>{props.note}</small>}
    </div>
  );
}

export function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const share = limit > 0 ? used / limit : 0;
  const tone = share >= 1 ? 'danger' : share >= 0.8 ? 'warning' : 'brand';
  const fill = tone === 'brand' ? 'brand-solid' : tone;
  return (
    <div className="bt-meter">
      <div>
        <span>{label}</span>
        <span>
          <b>{formatNumber(used)}</b> of {formatNumber(limit)}
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
      >
        <i style={{ width: `${Math.min(100, share * 100)}%`, background: `var(--${fill})` }} />
      </div>
      {share >= 0.8 && (
        <p style={{ color: `var(--${tone})` }}>
          <Icon name="circle-alert" size={14} />
          {share >= 1
            ? 'Limit reached. New events are dropped until midnight UTC.'
            : `${Math.round(share * 100)}% of today’s limit used`}
        </p>
      )}
    </div>
  );
}

export function KeyValueList(props: {
  items: readonly { label: string; value: ReactNode; mono?: boolean }[];
}) {
  return (
    <dl className="bt-kv">
      {props.items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd className={item.mono && item.value ? 'bt-mono' : undefined}>
            {item.value ?? <span className="bt-muted">Not recorded</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export interface Column {
  key: string;
  label: string;
  numeric?: boolean;
  mono?: boolean;
}

export function DataTable(props: {
  caption: string;
  columns: readonly Column[];
  rows: readonly (Record<string, ReactNode> & { id: string })[];
}) {
  return (
    <section
      className="bt-tablewrap"
      aria-label={props.caption}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it.
      tabIndex={0}
    >
      <table className="bt-table">
        <caption className="bt-sr">{props.caption}</caption>
        <thead>
          <tr>
            {props.columns.map((column) => (
              <th key={column.key} scope="col" className={column.numeric ? 'bt-r' : undefined}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr key={row.id}>
              {props.columns.map(({ key, mono, numeric }) => {
                const value = row[key];
                return (
                  <td key={key} className={cx(numeric && 'bt-r', mono && 'bt-mono')}>
                    {typeof value === 'number' ? formatNumber(value) : value}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function FilterBar(props: {
  query: string;
  onQuery: (query: string) => void;
  filters: readonly { name: string; value: string; onRemove: () => void }[];
  onClear: () => void;
  children?: ReactNode;
}) {
  return (
    <search className="bt-filter">
      <Input
        icon="search"
        type="search"
        placeholder="Search error, message or file"
        aria-label="Search issues"
        value={props.query}
        onChange={(event) => props.onQuery(event.target.value)}
      />
      {props.children}
      {props.filters.length > 0 && (
        <div className="bt-filters">
          {props.filters.map((filter) => (
            <Tag key={filter.name} {...filter} />
          ))}
          <Button variant="ghost" size="sm" onClick={props.onClear}>
            Clear all
          </Button>
        </div>
      )}
    </search>
  );
}
