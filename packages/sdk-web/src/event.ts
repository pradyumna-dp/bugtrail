import { type Frame, parseStack } from './stack.js';

/** The native event format, as described by spec/schema/event-batch.schema.json. */
export interface WebEvent {
  eventId: string;
  timestamp: string;
  platform: 'web';
  release?: string;
  environment?: string;
  userId?: string;
  error: { type: string; message: string; frames: Frame[] };
  context: Record<string, string | number | boolean>;
  tags?: Record<string, string>;
}

const MAX_MESSAGE = 4096;

export function describeError(thrown: unknown, fallbackType: string): WebEvent['error'] {
  // Checked by shape too: an error from another frame is not an instanceof this frame's Error.
  if (thrown instanceof Error || (isObject(thrown) && typeof thrown.message === 'string')) {
    const { name, message, stack } = thrown as Partial<Error>;
    return {
      type: String(name || 'Error').slice(0, 200),
      message: String(message).slice(0, MAX_MESSAGE),
      frames: parseStack(typeof stack === 'string' ? stack : undefined),
    };
  }
  return { type: fallbackType, message: describeValue(thrown).slice(0, MAX_MESSAGE), frames: [] };
}

function describeValue(value: unknown): string {
  if (isObject(value)) {
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return Object.prototype.toString.call(value);
    }
  }
  return String(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function newEventId(): string {
  // randomUUID is missing on pages served over plain HTTP; getRandomValues is not.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
