import type { StackFrame } from './event.js';

/** An error as its stack trace tells it. `type` and `message` are there when the trace names them. */
export interface ParsedStack {
  frames: StackFrame[];
  type?: string;
  message?: string;
}

const MAX_LINES = 400;
const number = (text: string | undefined) => (text === undefined ? undefined : Number(text));
const frame = (
  name: string | undefined,
  file: string | undefined,
  line?: string,
  column?: string,
): StackFrame => ({
  ...(name && { function: name.slice(0, 500) }),
  ...(file && { file: file.slice(0, 1000) }),
  // A number that no file has would make the event invalid.
  ...(line && Number(line) < 1e9 && { line: number(line) as number }),
  ...(column && Number(column) < 1e9 && { column: number(column) as number }),
});

type Parser = (lines: string[]) => ParsedStack;

/** One frame on each line. */
const byLine =
  (read: (line: string) => StackFrame | undefined): Parser =>
  (lines) => ({ frames: lines.map(read).filter((found) => found !== undefined) });

/** The code of OpenTelemetry and of Go itself that made the trace, above the place of the error. */
const GO_RECORDER =
  /^(?:runtime\/debug\.|go\.opentelemetry\.io\/otel\/sdk\/|runtime\.gopanic$|runtime\.(?:panicmem|sigpanic|goPanic\w*)$|panic$)/;

const go: Parser = (lines) => {
  const frames: StackFrame[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const place = /^\s+(\S.*\.(?:go|s)):(\d{1,9})(?: \+0x[0-9a-f]+)?\s*$/.exec(lines[i + 1] ?? '');
    const name = lines[i]?.trim();
    if (!place || !name || /^\s/.test(lines[i] ?? '')) continue;
    const plain = name
      .replace(/^created by /, '')
      .replace(/ in goroutine \d+$/, '')
      // The arguments, which are only addresses. "(*Shop)" in the middle stays.
      .replace(/\([^()]*\)$/, '');
    frames.push(frame(plain, place[1], place[2]));
    i += 1;
  }
  const last = frames.map(({ function: name = '' }) => GO_RECORDER.test(name)).lastIndexOf(true);
  // A panic passes through the recorder and comes from above it, so everything up to it goes.
  return { frames: last >= 0 && last < frames.length - 1 ? frames.slice(last + 1) : frames };
};

/** Java and Kotlin. The last cause is what went wrong first; the Android SDK reports that one too. */
const java: Parser = (lines) => {
  let result: ParsedStack = { frames: [] };
  for (const line of lines) {
    const cause = /^Caused by: ([\w$.]+)(?:: (.*))?$/.exec(line);
    if (cause?.[1]) {
      result = { frames: [], type: cause[1], ...(cause[2] && { message: cause[2] }) };
      continue;
    }
    const at = /^\s*at (?:[\w.@-]*\/\/?)?([\w$.<>-]+)\(([^():]*)(?::(\d{1,9}))?\)/.exec(line);
    if (at) result.frames.push(frame(at[1], /\./.test(at[2] ?? '') ? at[2] : undefined, at[3]));
  }
  return result;
};

const javascript = byLine((line) => {
  const chrome =
    /^\s*at (?:(?:async )?(.{1,300}?) \()?((?:[a-z][\w+.-]*:|[A-Z]:\\|\/|\.|<)[^()]{0,1000}?):(\d{1,9}):(\d{1,9})\)?$/.exec(
      line,
    );
  if (chrome) return frame(chrome[1], chrome[2], chrome[3], chrome[4]);
  const firefox = /^([^@\s]{0,300})@(\S{1,1000}?):(\d{1,9}):(\d{1,9})$/.exec(line);
  return firefox ? frame(firefox[1], firefox[2], firefox[3], firefox[4]) : undefined;
});

/** The newest call is last. After "During handling of …", the last part is the error itself. */
const python: Parser = (lines) => {
  let frames: StackFrame[] = [];
  for (const line of lines) {
    if (line.startsWith('Traceback (most recent call last)')) frames = [];
    const at = /^\s*File "([^"]{1,1000})", line (\d{1,9})(?:, in (.{1,300}))?$/.exec(line);
    if (at) frames.push(frame(at[3], at[1], at[2]));
  }
  return { frames: frames.reverse() };
};

const dotnet = byLine((line) => {
  const at = /^\s*at ([^()\s][^()]{0,500})\([^()]*\)(?: in (.{1,1000}):line (\d{1,9}))?\s*$/.exec(
    line,
  );
  return at ? frame(at[1], at[2], at[3]) : undefined;
});

const ruby = byLine((line) => {
  const at = /^\s*(?:from )?(\S[^:]{0,1000}):(\d{1,9}):in [`'](.{1,300}?)'/.exec(line);
  return at ? frame(at[3], at[1], at[2]) : undefined;
});

const php = byLine((line) => {
  const at = /^#\d{1,4} (.{1,1000})\((\d{1,9})\): (.{1,300}?)\(/.exec(line);
  return at ? frame(at[3], at[1], at[2]) : undefined;
});

const RUST_RECORDER =
  /^(?:std::(?:backtrace|panicking|panic|sys|rt)|core::panicking|rust_begin_unwind|__rust|backtrace::|anyhow::|eyre::|color_eyre::)/;
const rust: Parser = (lines) => {
  const frames: StackFrame[] = [];
  for (const line of lines) {
    const name = /^\s*\d{1,4}: (?:0x[0-9a-f]+ - )?(.{1,500})$/.exec(line)?.[1];
    // The hash at the end differs in every build.
    if (name) frames.push(frame(name.replace(/::h[0-9a-f]{16}$/, ''), undefined));
    const at = /^\s+at (.{1,1000}?):(\d{1,9})(?::(\d{1,9}))?\s*$/.exec(line);
    const last = frames.at(-1);
    if (at && last) frames[frames.length - 1] = frame(last.function, at[1], at[2], at[3]);
  }
  const first = frames.findIndex(({ function: name = '' }) => !RUST_RECORDER.test(name));
  return { frames: first > 0 ? frames.slice(first) : frames };
};

const PARSERS: Record<string, Parser> = {
  // First, because the places in it look like those of JavaScript.
  rust,
  go,
  java,
  nodejs: javascript,
  webjs: javascript,
  python,
  dotnet,
  ruby,
  php,
};

/** How much a parser made of a trace. Several read some of the lines of another language. */
const toldBy = ({ frames }: ParsedStack) =>
  frames.reduce((sum, found) => sum + Object.keys(found).length, 0);

/** Reads a stack trace as its language prints it. An unknown language is found out by trying. */
export function parseStack(text: string, language?: string): ParsedStack {
  const lines = text.split(/\r?\n/, MAX_LINES).map((line) => line.slice(0, 2000));
  const known = language && Object.hasOwn(PARSERS, language) ? PARSERS[language] : undefined;
  const first = known?.(lines);
  if (first && first.frames.length > 0) return first;
  return Object.values(PARSERS)
    .map((parse) => parse(lines))
    .reduce((best, one) => (toldBy(one) > toldBy(best) ? one : best), { frames: [] });
}
