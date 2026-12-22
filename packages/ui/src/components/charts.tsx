import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Button, cx, formatNumber } from './basics';
import { DataTable } from './data';

/** Small bars without axes, for a table row. */
export function TrendSpark(props: {
  data: readonly number[];
  width?: number;
  height?: number;
  label?: string;
}) {
  const { data, width = 104, height = 28, label } = props;
  const peak = Math.max(1, ...data);
  const step = width / data.length;
  const text =
    label && `${label}: latest ${formatNumber(data.at(-1) ?? 0)}, peak ${formatNumber(peak)}`;
  return (
    <svg
      className="bt-spark"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      {...(text ? { role: 'img', 'aria-label': text } : { 'aria-hidden': true })}
    >
      {data.map((value, i) => {
        const bar = value ? Math.max(2, (value / peak) * height) : 1;
        return (
          <rect
            key={i}
            x={i * step}
            y={height - bar}
            width={Math.max(1, step - 1.5)}
            height={bar}
            rx={Math.min(1.5, bar / 2)}
            fill={value ? 'var(--chart-volume)' : 'var(--border-soft)'}
          />
        );
      })}
    </svg>
  );
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.max(240, element.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A round number that is not below the value, and whose half is a whole number of events. */
export function roundUp(value: number): number {
  if (value <= 10) return Math.max(2, Math.ceil(value / 2) * 2);
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((s) => s * power >= value) ?? 10;
  return step * power;
}

export function shorten(value: number): string {
  if (value >= 1e6) return `${+(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${+(value / 1e3).toFixed(1)}k`;
  return String(+value.toFixed(1));
}

export interface Series {
  name: string;
  data: readonly number[];
}

/** A bar whose upper corners are round, standing flat on what is below it. */
function barPath(x: number, y: number, width: number, height: number, round: number) {
  const r = Math.min(round, width / 2, height);
  return `M${x} ${y + height}V${y + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${y + height}z`;
}

const LEFT = 36;
const TOP = 8;
const BOTTOM = 22;

export function EventsChart(props: {
  title: string;
  labels: readonly string[];
  /** Shorter names for below the bars. */
  ticks?: readonly string[];
  /** Up to five, always in the same order, so that a colour keeps its meaning. */
  series: readonly Series[];
  height?: number;
  /** Shows every n-th label. */
  tickEvery: number;
  action?: ReactNode;
}) {
  const { labels, series, title, height = 180 } = props;
  const [ref, width] = useWidth();
  const [showTable, setShowTable] = useState(false);
  const [at, setAt] = useState<number | null>(null);

  const single = series.length <= 1;
  const color = (i: number) => (single ? 'var(--chart-volume)' : `var(--chart-${i + 1})`);
  const totals = labels.map((_, i) => series.reduce((sum, s) => sum + (s.data[i] ?? 0), 0));
  const peak = Math.max(0, ...totals);
  const top = roundUp(peak);
  const y = (value: number) => TOP + (1 - value / top) * (height - TOP - BOTTOM);
  const step = (width - LEFT) / Math.max(1, labels.length);
  const bar = Math.min(24, Math.max(2, step - Math.max(2, step * 0.28)));
  const tickEvery = width < 480 ? props.tickEvery * 2 : props.tickEvery;

  function onKeyDown(event: KeyboardEvent) {
    const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const last = labels.length - 1;
    if (move) {
      event.preventDefault();
      setAt(at === null ? (move > 0 ? 0 : last) : Math.max(0, Math.min(last, at + move)));
    } else if (event.key === 'Escape') setAt(null);
  }

  return (
    <figure className="bt-chart">
      <figcaption>
        <b>{title}</b>
        {!single && (
          <ul>
            {series.map((s, i) => (
              <li key={s.name}>
                <i style={{ background: color(i) }} />
                {s.name}
              </li>
            ))}
          </ul>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={showTable}
          onClick={() => setShowTable(!showTable)}
        >
          {showTable ? 'Show chart' : 'Show table'}
        </Button>
        {props.action}
      </figcaption>
      {showTable ? (
        <DataTable
          caption={title}
          columns={[
            { key: 'time', label: 'Time' },
            ...series.map((s) => ({ key: s.name, label: s.name, numeric: true })),
            ...(single ? [] : [{ key: 'total', label: 'Total', numeric: true }]),
          ]}
          rows={labels.map((time, i) => ({
            id: String(i),
            time,
            total: totals[i],
            ...Object.fromEntries(series.map((s) => [s.name, s.data[i]])),
          }))}
        />
      ) : (
        <div ref={ref} className="bt-plot">
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`${title}. ${labels.length} time slots, peak ${formatNumber(peak)}. Use left and right arrow keys to read values.`}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys read out the values.
            tabIndex={0}
            onKeyDown={onKeyDown}
            onBlur={() => setAt(null)}
            onPointerLeave={() => setAt(null)}
          >
            {[0, 0.5, 1].map((share) => (
              <g key={share}>
                <path
                  d={`M${LEFT} ${y(top * share)}H${width}`}
                  stroke={share ? 'var(--border)' : 'var(--border-strong)'}
                />
                <text x={LEFT - 8} y={y(top * share) + 4} textAnchor="end">
                  {shorten(top * share)}
                </text>
              </g>
            ))}
            {labels.map((label, i) => {
              let below = 0;
              const highest = series.findLastIndex((s) => s.data[i]);
              return (
                <g key={i}>
                  <g className={cx('bt-bars', at !== null && at !== i && 'bt-dim')}>
                    {series.map((s, k) => {
                      const value = s.data[i] ?? 0;
                      if (!value) return null;
                      const barTop = y(below + value);
                      const barHeight = y(below) - barTop;
                      const stacked = below > 0;
                      below += value;
                      return (
                        <path
                          key={s.name}
                          d={barPath(
                            LEFT + i * step + (step - bar) / 2,
                            barTop,
                            bar,
                            // A gap keeps stacked colours apart; it shrinks with small bars.
                            Math.max(1.5, barHeight - (stacked ? Math.min(2, barHeight / 5) : 0)),
                            k === highest ? 4 : 0,
                          )}
                          fill={color(k)}
                        />
                      );
                    })}
                  </g>
                  {i % tickEvery === 0 && (
                    <text x={LEFT + i * step + step / 2} y={height - 4} textAnchor="middle">
                      {props.ticks?.[i] ?? label}
                    </text>
                  )}
                  <rect
                    x={LEFT + i * step}
                    y={TOP}
                    width={step}
                    height={height - TOP - BOTTOM}
                    fill="transparent"
                    onPointerEnter={() => setAt(i)}
                  />
                </g>
              );
            })}
          </svg>
          {at !== null && (
            <div
              className="bt-tip"
              role="status"
              style={
                LEFT + at * step > width / 2
                  ? { right: width - (LEFT + at * step + step / 2) + 14 }
                  : { left: LEFT + at * step + step / 2 + 14 }
              }
            >
              <b>{labels[at]}</b>
              {series.map((s, i) => (
                <span key={s.name}>
                  <i style={{ background: color(i) }} />
                  {s.name}
                  <em>{formatNumber(s.data[at] ?? 0)}</em>
                </span>
              ))}
              {!single && (
                <span className="bt-tot">
                  Total<em>{formatNumber(totals[at] ?? 0)}</em>
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
