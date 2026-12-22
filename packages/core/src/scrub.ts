import type { BugtrailEvent } from './event.js';

/**
 * Returns the text with anything private removed. `path` says where the text came from, such as
 * "error.message" or "context.url". Team rules run after the default ones.
 */
export type ScrubRule = (text: string, path: string) => string;

const REDACTED = '[redacted]';

const SECRET_NAME =
  'password|passwd|pwd|secret|token|api[_-]?key|authorization|cookie|credential|session[_-]?id';
const secretName = new RegExp(SECRET_NAME, 'i');

// Every repeat below has an upper bound, because this text is attacker-controlled and an
// unbounded pattern could be made to run for a very long time.
const urlCredentials = /\/\/[^\s/@:]{1,256}:[^\s/@]{1,256}@/g;
const bearer = /\b(bearer|basic)\s{1,5}[\w.~+/=-]{8,4096}/gi;
const jwt = /\beyJ[\w-]{5,2048}\.[\w-]{1,4096}(?:\.[\w-]{0,2048})?/g;
const assignment = new RegExp(
  `([\\w-]{0,40}(?:${SECRET_NAME})[\\w-]{0,40}["']?\\s{0,5}[:=]\\s{0,5}["']?)([^\\s"'&,;}]{1,4096})`,
  'gi',
);
const email = /[\w.%+-]{1,64}(?:@|%40)[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}/gi;
const cardLike = /\b\d(?:[ -]?\d){12,18}\b/g;

function passesLuhn(candidate: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = candidate.length - 1; i >= 0; i--) {
    const digit = candidate.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) continue;
    const value = double ? digit * 2 : digit;
    sum += value > 9 ? value - 9 : value;
    double = !double;
  }
  return sum % 10 === 0;
}

const defaultRule: ScrubRule = (text) =>
  text
    .replace(urlCredentials, `//${REDACTED}@`)
    .replace(bearer, `$1 ${REDACTED}`)
    .replace(jwt, REDACTED)
    .replace(assignment, `$1${REDACTED}`)
    .replace(email, REDACTED)
    .replace(cardLike, (match) => (passesLuhn(match) ? REDACTED : match));

export interface ScrubLimits {
  maxStackFrames: number;
  maxTextLength: number;
}

/** Removes private data, then cuts long text. Cutting first could leave half a secret behind. */
export function scrubEvent(
  event: BugtrailEvent,
  limits: ScrubLimits,
  teamRules: readonly ScrubRule[] = [],
): BugtrailEvent {
  const rules = [defaultRule, ...teamRules];
  // Text far past the kept length is dropped first, to bound the work per field.
  const workLength = limits.maxTextLength * 4;

  const text = (value: string, path: string) =>
    rules
      .reduce((current, rule) => rule(current, path), value.slice(0, workLength))
      .slice(0, limits.maxTextLength);

  const attributes = <T extends string | number | boolean>(
    record: Record<string, T>,
    path: string,
  ): Record<string, T | string> =>
    Object.fromEntries(
      Object.entries(record).map(([name, value]) => {
        if (secretName.test(name)) return [name, REDACTED];
        const original = String(value);
        const scrubbed = text(original, `${path}.${name}`);
        // Numbers and booleans keep their type unless a rule changed them.
        return [name, scrubbed === original ? value : scrubbed];
      }),
    );

  const { error, context, tags } = event;
  return {
    ...event,
    error: {
      type: text(error.type, 'error.type'),
      message: text(error.message, 'error.message'),
      ...(error.frames && {
        frames: error.frames.slice(0, limits.maxStackFrames).map((frame) => ({
          ...frame,
          ...(frame.function !== undefined && {
            function: text(frame.function, 'error.frames.function'),
          }),
          ...(frame.file !== undefined && { file: text(frame.file, 'error.frames.file') }),
        })),
      }),
    },
    ...(context && { context: attributes(context, 'context') }),
    ...(tags && { tags: attributes(tags, 'tags') }),
  };
}
