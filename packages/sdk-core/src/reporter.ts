import type { SdkEvent } from './event.js';
import {
  type Context,
  causeLine,
  describeCause,
  describeError,
  newEventId,
  type Platform,
} from './event.js';
import type { Frame } from './stack.js';
import { createTransport, type TransportOptions } from './transport.js';

/** Options that every SDK has. */
export interface ReporterOptions {
  /** The Bugtrail API URL, such as https://errors.example.com. */
  url: string;
  /** An ingest key. Never use a read key here. */
  key: string;
  /** The version of your app, such as "2.4.1". Needed to notice errors that come back. */
  release?: string;
  /** Such as "production" or "staging". */
  environment?: string;
  /** Added to every event. */
  tags?: Record<string, string>;
  /**
   * Sees every event before it is sent. Return it, changed or not, or null to drop it. The server
   * removes emails, tokens and card numbers too, but only after they have left your app.
   */
  beforeSend?: (event: SdkEvent) => SdkEvent | null;
}

export interface CaptureOptions {
  tags?: Record<string, string>;
  /** Facts about what happened, such as `{ orderId: 'A17', items: 3 }`. */
  context?: Context;
  /** Who was affected. An ID says enough; avoid names and emails. */
  userId?: string;
}

/** What an SDK knows about an error that it caught by itself. */
export interface CaptureDetails {
  fallbackType?: string;
  /** Frames at the top of the stack that belong to the SDK. */
  skipFrames?: number;
  /** The error that this one is reported in place of, so that it is not reported as well. */
  insteadOf?: unknown;
}

export interface Reporter {
  /** Never throws. `fallbackType` names a thrown value that is not an Error. */
  capture(thrown: unknown, options?: CaptureOptions & CaptureDetails): void;
  flush(timeoutMs?: number): Promise<void>;
}

export interface ReporterSetup extends TransportOptions {
  platform: Platform;
  ingestPath?: string | undefined;
  /** Read for every event, so it can change. */
  context: () => Context;
  userId?: () => string | undefined;
  /** A random ID of this installation, so its events can be found and deleted. */
  installId?: () => string | undefined;
  /** Rewrites the file of every frame, such as to leave out where the app is installed. */
  fileName?: (file: string) => string;
  /** During development, puts the lines of the source in place of those of the built files. */
  mapFrames?: () => ((frames: Frame[]) => Promise<Frame[]>) | undefined;
}

export const FLUSH_MS = 5000;
const MAP_FRAMES_MS = 2000;

export function createReporter(options: ReporterOptions, setup: ReporterSetup): Reporter {
  const { url, key } = options;
  const endpoint = url.replace(/\/+$/, '') + (setup.ingestPath ?? '/api/v1/events');
  const transport = createTransport(endpoint, key, setup);
  const seen = new WeakSet<object>();
  let mapping: Promise<unknown> = Promise.resolve();

  function send(event: SdkEvent) {
    const kept = options.beforeSend ? options.beforeSend(event) : event;
    if (kept) transport.send(kept);
  }

  return {
    capture(thrown, extra = {}) {
      // Reporting an error must never cause another one in the app.
      try {
        // An error that is captured and then rethrown reaches us twice.
        if (typeof thrown === 'object' && thrown !== null) {
          if (seen.has(thrown)) return;
          seen.add(thrown);
        }
        const { insteadOf } = extra;
        if (typeof insteadOf === 'object' && insteadOf !== null) {
          if (seen.has(insteadOf)) return;
          seen.add(insteadOf);
        }
        const tags = { ...options.tags, ...extra.tags };
        const userId = extra.userId ?? setup.userId?.();
        const installId = setup.installId?.();
        const cause = describeCause(thrown);
        const error = describeError(thrown, extra.fallbackType ?? 'Error');
        if (extra.skipFrames) error.frames = error.frames.slice(extra.skipFrames);
        if (setup.fileName) {
          for (const frame of [...error.frames, cause?.frame]) {
            if (frame?.file) frame.file = setup.fileName(frame.file);
          }
        }
        const event: SdkEvent = {
          eventId: newEventId(),
          timestamp: new Date().toISOString(),
          platform: setup.platform,
          ...(options.release && { release: options.release }),
          ...(options.environment && { environment: options.environment }),
          ...(userId && { userId }),
          ...(installId && { installId }),
          error,
          context: {
            ...setup.context(),
            ...(cause && { cause: causeLine(cause) }),
            ...extra.context,
          },
          ...(Object.keys(tags).length > 0 && { tags }),
        };
        const mapFrames = setup.mapFrames?.();
        if (!mapFrames) return send(event);

        const { frames } = event.error;
        const mapped = mapFrames(cause?.frame ? [...frames, cause.frame] : frames).then((all) => {
          if (cause?.frame && event.context.cause === causeLine(cause)) {
            event.context.cause = causeLine({ ...cause, frame: all[frames.length] });
          }
          event.error.frames = all.slice(0, frames.length);
        });
        const waited = Promise.race([
          mapped,
          new Promise((resolve) => setTimeout(resolve, MAP_FRAMES_MS)),
        ]);
        const done = waited.catch(() => {}).then(() => send(event));
        mapping = Promise.all([mapping, done]).catch(() => {});
      } catch {
        // Nothing useful can be done here.
      }
    },
    async flush(timeoutMs = FLUSH_MS) {
      if (setup.mapFrames?.()) await mapping;
      await transport.idle(timeoutMs);
    },
  };
}
