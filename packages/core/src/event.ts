import { z } from 'zod';

export const PLATFORMS = [
  'web',
  'android',
  'ios',
  'desktop',
  'node',
  'java',
  'go',
  'rust',
  'python',
  'dotnet',
  'php',
  'ruby',
  'other',
] as const;

const MAX_ATTRIBUTES = 50;
const shortText = z.string().max(200);

function attributes<T extends z.ZodType>(value: T) {
  return z
    .record(z.string(), value)
    .refine((record) => Object.keys(record).length <= MAX_ATTRIBUTES, {
      message: `must have at most ${MAX_ATTRIBUTES} entries`,
    });
}

const frameSchema = z.object({
  function: z.string().optional(),
  file: z.string().optional(),
  line: z.int().min(0).optional(),
  column: z.int().min(0).optional(),
});

/** Keep in step with spec/schema/event-batch.schema.json; the fixtures test both. */
const eventSchema = z.object({
  eventId: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'must be a UUID')
    .toLowerCase(),
  timestamp: z.iso.datetime(),
  platform: z.enum(PLATFORMS),
  release: shortText.optional(),
  environment: shortText.optional(),
  traceId: z
    .string()
    .regex(/^[0-9a-f]{32}$/, 'must be 32 lowercase hex characters')
    .optional(),
  userId: shortText.optional(),
  installId: shortText.optional(),
  error: z.object({
    type: shortText.min(1),
    message: z.string(),
    frames: z.array(frameSchema).optional(),
  }),
  context: attributes(z.union([z.string(), z.number(), z.boolean()])).optional(),
  tags: attributes(z.string()).optional(),
});

const batchSchema = z.object({
  events: z.array(z.unknown()).min(1),
  /** Only a statistic, so a wrong one is left out instead of refusing the events. */
  dropped: z
    .object({ count: z.int().min(1), since: z.iso.datetime() })
    .optional()
    .catch(undefined),
});

export type Platform = (typeof PLATFORMS)[number];
export type BugtrailEvent = z.infer<typeof eventSchema> & {
  /** Where the event came from. Set by the server, and only in projects that keep it. */
  ip?: string;
};
export type EventError = BugtrailEvent['error'];
export type StackFrame = z.infer<typeof frameSchema>;

export interface RejectedEvent {
  index: number;
  problems: string[];
}

export interface ParsedBatch {
  events: { index: number; event: BugtrailEvent }[];
  rejected: RejectedEvent[];
  /** What the app gave up on before this batch, and since when. */
  dropped: { count: number; since: number } | null;
}

/** Returns null when the body is not a batch at all. One bad event does not reject the others. */
export function parseBatch(body: unknown): ParsedBatch | null {
  const batch = batchSchema.safeParse(body);
  if (!batch.success) return null;

  const events: ParsedBatch['events'] = [];
  const rejected: RejectedEvent[] = [];
  batch.data.events.forEach((candidate, index) => {
    const result = eventSchema.safeParse(candidate);
    if (result.success) {
      events.push({ index, event: result.data });
    } else {
      const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
      rejected.push({ index, problems });
    }
  });
  const { dropped } = batch.data;
  return {
    events,
    rejected,
    dropped: dropped ? { count: dropped.count, since: Date.parse(dropped.since) } : null,
  };
}
