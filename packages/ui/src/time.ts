const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "4 min ago", for lists. */
export function timeAgo(time: string | number, now = Date.now()): string {
  const age = Math.max(0, now - new Date(time).getTime());
  if (age < MINUTE) return 'just now';
  if (age < HOUR) return `${Math.floor(age / MINUTE)} min ago`;
  if (age < DAY) return `${Math.floor(age / HOUR)} h ago`;
  if (age < 60 * DAY) return `${Math.floor(age / DAY)} d ago`;
  return new Date(time).toLocaleDateString('en-GB', { dateStyle: 'medium' });
}

/** "in 5 days", for something that ends. */
export function timeUntil(time: number, now = Date.now()): string {
  const left = time - now;
  if (left < DAY) return 'within a day';
  if (left < 60 * DAY)
    return `in ${Math.floor(left / DAY)} days`.replace(/^in 1 days$/, 'in 1 day');
  return `on ${new Date(time).toLocaleDateString('en-GB', { dateStyle: 'medium' })}`;
}

/** The exact time with its zone, for details. */
export function exactTime(time: string | number): string {
  return new Date(time).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  });
}

/**
 * Names for the time slots of a chart, in the reader's own time zone. `labels` are exact; `ticks`
 * leave out the hour when a chart covers several days.
 */
export function slotLabels(from: string, bucketHours: number, buckets: number) {
  const start = new Date(from).getTime();
  const slots = Array.from({ length: buckets }, (_, i) => {
    const slot = new Date(start + i * bucketHours * HOUR);
    const day = slot.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    if (bucketHours >= 24) return { label: day, tick: day };
    const hour = slot.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return bucketHours === 1
      ? { label: `${day}, ${hour}`, tick: hour }
      : { label: `${day}, from ${hour}`, tick: day };
  });
  return { labels: slots.map((slot) => slot.label), ticks: slots.map((slot) => slot.tick) };
}
