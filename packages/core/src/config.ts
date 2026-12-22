import { z } from 'zod';
import type { FingerprintRule } from './fingerprint.js';
import type { ScrubRule } from './scrub.js';
import type { StorageAdapter } from './storage.js';

const positive = z.int().positive();

const limitsSchema = z.strictObject({
  /** Largest accepted request body. */
  maxBodyBytes: positive.default(256 * 1024),
  maxEventsPerBatch: positive.default(20),
  /** Deeper stacks are cut, keeping the frames nearest the error. */
  maxStackFrames: positive.default(50),
  /** Longer messages and attribute values are cut. */
  maxTextLength: positive.max(16_384).default(4096),
});

const isFunction = (value: unknown) => typeof value === 'function';

const configSchema = z.strictObject({
  storage: z.custom<StorageAdapter>(
    (value) => typeof (value as StorageAdapter | undefined)?.recordEvent === 'function',
    'must be a storage adapter, such as d1Storage(env.DB)',
  ),
  /** Only inline processing exists so far; queues come later. */
  dispatcher: z.literal('inline').default('inline'),
  /** The path Bugtrail is mounted on in library mode, such as "/bugtrail". */
  basePath: z
    .string()
    .regex(/^(\/[^/?#]+)*$/, 'must be empty, or start with "/" and not end with one')
    .default(''),
  limits: limitsSchema.prefault({}),
  scrubRules: z.array(z.custom<ScrubRule>(isFunction, 'must be a function')).default([]),
  fingerprintRules: z
    .array(z.custom<FingerprintRule>(isFunction, 'must be a function'))
    .default([]),
  /** Called when processing fails after the response was sent. Logs to the console by default. */
  onError: z
    .custom<(error: unknown) => void>(isFunction, 'must be a function')
    .default(() => (error: unknown) => console.error('[bugtrail]', error)),
});

export type BugtrailConfig = z.input<typeof configSchema>;
export type ResolvedConfig = z.output<typeof configSchema>;
export type Limits = ResolvedConfig['limits'];

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export function resolveConfig(config: BugtrailConfig): ResolvedConfig {
  const result = configSchema.safeParse(config);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    (i) => `  ${i.path.join('.') || 'config'}: ${i.message}`,
  );
  throw new ConfigError(`Invalid Bugtrail config:\n${problems.join('\n')}`);
}
