import type { BugtrailEvent, StackFrame } from './event.js';
import type { StorageAdapter } from './storage.js';

/**
 * One position in a built file, and what it was built from. Lines count from 1 and columns from 0,
 * in both files.
 */
export interface Mapping {
  line: number;
  column: number;
  /** Null for code that the build tool added. */
  source: { file: string; line: number; column: number; function: string | null } | null;
}

interface Part {
  files: string[];
  functions: string[];
  /**
   * Six numbers for each mapping: line, column, file, source line, source column and function. All
   * but the file and the function are differences to the mapping before. -1 means none.
   */
  map: number[];
}

const FIELDS = 6;

/** Packs neighbouring mappings, sorted by position, for the storage adapter. */
export function encodePart(mappings: readonly Mapping[]): Promise<string> {
  const part: Part = { files: [], functions: [], map: [] };
  const indexIn = (list: Map<string, number>, value: string) => {
    const known = list.get(value);
    if (known !== undefined) return known;
    list.set(value, list.size);
    return list.size - 1;
  };
  const files = new Map<string, number>();
  const functions = new Map<string, number>();
  let [line, column, sourceLine, sourceColumn] = [0, 0, 0, 0];
  for (const mapping of mappings) {
    const { source } = mapping;
    part.map.push(
      mapping.line - line,
      mapping.column - (mapping.line === line ? column : 0),
      source ? indexIn(files, source.file) : -1,
      source ? source.line - sourceLine : 0,
      source ? source.column - sourceColumn : 0,
      source?.function ? indexIn(functions, source.function) : -1,
    );
    ({ line, column } = mapping);
    if (source) [sourceLine, sourceColumn] = [source.line, source.column];
  }
  part.files = [...files.keys()];
  part.functions = [...functions.keys()];
  return compress(JSON.stringify(part));
}

/** Finds what the code at a position was built from. */
function lookUp(part: Part, line: number, column: number): Mapping['source'] {
  const { files, functions, map } = part;
  let found: Mapping['source'] = null;
  let [atLine, atColumn, sourceLine, sourceColumn] = [0, 0, 0, 0];
  for (let i = 0; i < map.length; i += FIELDS) {
    // Read one by one, because this runs thousands of times for each error.
    const lines = map[i] as number;
    const columns = map[i + 1] as number;
    const file = map[i + 2] as number;
    const name = map[i + 5] as number;
    atLine += lines;
    atColumn = lines === 0 ? atColumn + columns : columns;
    if (atLine > line || (atLine === line && atColumn > column)) break;
    sourceLine += map[i + 3] as number;
    sourceColumn += map[i + 4] as number;
    found =
      // A line without mappings of its own has nothing to do with the line above it.
      file < 0 || atLine !== line
        ? null
        : {
            file: files[file] as string,
            line: sourceLine,
            column: sourceColumn,
            function: functions[name] ?? null,
          };
  }
  return found;
}

const MAX_FRAMES = 30;
const BUILT_FILE = /\.[cm]?js$/i;
/** How the SDKs write where a cause was thrown: "TypeError: x (submit, https://a.co/app.js:1:42)". */
const CAUSE_PLACE = / \((?:([^()]*), )?([^()\s]+):(\d+):(\d+)\)$/;

/** Every way to name a file by the end of its path, such as "a/b.js" and "b.js" for "/a/b.js". */
export function pathEndings(file: string): string[] {
  const parts = file
    .replaceAll('\\', '/')
    .replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, '')
    .replace(/[?#].*$/, '')
    .split('/')
    .filter(Boolean);
  return parts.map((_, i) => parts.slice(i).join('/')).slice(-10);
}

/**
 * Puts the source's files, lines and function names in place of those of the built files, where
 * source maps were uploaded for the event's release. Everything else stays as it is.
 */
export async function translateEvent(
  event: BugtrailEvent,
  projectId: string,
  storage: StorageAdapter,
): Promise<BugtrailEvent> {
  const { release } = event;
  const frames = event.error.frames ?? [];
  const cause = event.context?.cause;
  const place = typeof cause === 'string' ? CAUSE_PLACE.exec(cause) : null;
  const all: StackFrame[] = frames.slice(0, MAX_FRAMES);
  if (place) {
    const [, name, file, line, column] = place;
    all.push({
      ...(name && { function: name }),
      file: file as string,
      line: Number(line),
      column: Number(column),
    });
  }
  const wanted = all.flatMap((frame, index) => {
    const files = pathEndings(frame.file ?? '');
    if (!frame.line || !frame.column || !BUILT_FILE.test(files.at(-1) ?? '')) return [];
    // Browsers count columns from 1.
    return [{ index, position: { files, line: frame.line, column: frame.column - 1 } }];
  });
  if (!release || wanted.length === 0) return event;

  const found = await storage.findSourceMapParts({
    projectId,
    release,
    positions: wanted.map(({ position }) => position),
    at: Date.now(),
  });
  const parts = new Map<string, Promise<Part>>();
  const translated = new Map<number, StackFrame>();
  for (const [i, { index, position }] of wanted.entries()) {
    const data = found[i];
    if (!data) continue;
    const part = parts.get(data) ?? decompress(data).then((text) => JSON.parse(text) as Part);
    parts.set(data, part);
    const source = lookUp(await part, position.line, position.column);
    if (!source) continue;
    translated.set(index, {
      ...(source.function && { function: source.function }),
      file: source.file,
      line: source.line,
      column: source.column + 1,
    });
  }
  if (translated.size === 0) return event;

  const root = place && translated.get(all.length - 1);
  return {
    ...event,
    error: {
      ...event.error,
      frames: frames.map((frame, i) => (i < MAX_FRAMES && translated.get(i)) || frame),
    },
    ...(root && {
      context: {
        ...event.context,
        cause: `${(cause as string).slice(0, place.index)} (${root.function ? `${root.function}, ` : ''}${root.file}:${root.line}:${root.column})`,
      },
    }),
  };
}

async function compress(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

function decompress(data: string): Promise<string> {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  return new Response(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
  ).text();
}
