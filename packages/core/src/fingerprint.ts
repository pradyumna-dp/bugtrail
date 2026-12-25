import { sha256Hex } from './crypto.js';
import type { BugtrailEvent, StackFrame } from './event.js';
import { isOwnFrame } from './frames.js';

/**
 * Overrides grouping. Events for which a rule returns the same text share an issue; return
 * undefined to leave the event to the next rule, or to the default grouping.
 */
export type FingerprintRule = (event: BugtrailEvent) => string | undefined;

const TOP_FRAMES = 5;

/** Replaces the parts of a message that change between occurrences of one error. */
export function messagePattern(message: string): string {
  return message
    .replace(/\bhttps?:\/\/[^\s"')]+/gi, '<url>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b(?=[a-f]*\d)[0-9a-f]{8,}\b/gi, '<id>')
    .replace(/\d+/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeBuildHash(part: string): boolean {
  if (!/^\w{8,64}$/.test(part)) return false;
  if (/\d/.test(part)) return true;
  // Vite hashes are eight characters and can lack a digit, such as "BkHxQmZa".
  return part.length === 8 && /[a-z]/.test(part) && /.[A-Z]/.test(part);
}

/** "https://cdn.example.com/assets/app-4f2a91bc.js?v=2" becomes "/assets/app.js". */
export function stableFile(file: string): string {
  const path = file
    .replaceAll('\\', '/')
    .replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, '')
    .replace(/[?#].*$/, '');
  const slash = path.lastIndexOf('/') + 1;
  const [first = '', ...rest] = path.slice(slash).split(/(?=[.-])/);
  const kept = rest.filter((part) => !looksLikeBuildHash(part.slice(1)));
  return path.slice(0, slash) + first + kept.join('');
}

// Console input, injected scripts and browser extensions. They differ from one visitor to the next.
const injectedFile = /^(?:<anonymous>$|debugger eval code$|[a-z-]+-extension:)/i;

/**
 * The frames that identify an error: the app's own when there are any. A framework reaches the same
 * code in several ways, such as a first render and an update, and that must not split an issue.
 */
function groupingFrames(frames: StackFrame[]): StackFrame[] {
  const own = frames.filter(isOwnFrame);
  if (own.length > 0) return own.slice(0, TOP_FRAMES);
  const known = frames.filter((frame) => !injectedFile.test(frame.file ?? ''));
  return (known.length > 0 ? known : frames).slice(0, TOP_FRAMES);
}

function stableFrame(frame: StackFrame): string {
  // Line numbers are left out: they move with every release and would split the issue.
  return `${frame.function ?? '?'}@${frame.file ? stableFile(frame.file) : '?'}`;
}

export async function fingerprint(
  event: BugtrailEvent,
  rules: readonly FingerprintRule[] = [],
): Promise<string> {
  for (const rule of rules) {
    const custom = rule(event);
    if (custom !== undefined) return sha256Hex(JSON.stringify(['custom', custom]));
  }
  const { type, message, frames = [] } = event.error;
  return sha256Hex(
    JSON.stringify([
      'default-1',
      type,
      messagePattern(message),
      ...groupingFrames(frames).map(stableFrame),
    ]),
  );
}

export function culprit(event: BugtrailEvent): string | null {
  const top = event.error.frames?.[0];
  if (!top) return null;
  const file = top.file ? stableFile(top.file).split('/').pop() : undefined;
  if (top.function && file) return `${top.function} (${file})`;
  return top.function ?? file ?? null;
}
