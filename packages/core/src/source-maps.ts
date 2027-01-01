import { compress, decompress } from './compress.js';
import type { BugtrailEvent, StackFrame } from './event.js';
import { translateR8 } from './r8.js';
import type { StorageAdapter } from './storage.js';

export { encodeR8Mapping, R8_FILE } from './r8.js';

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
  /** Only in the part at `NAMES_AT`: the source's name for each component, by its name in the build. */
  components?: Record<string, string>;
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

/** Where a built file keeps the names of its components: before its first line, which is 1. */
export const NAMES_AT = { line: 0, column: 0 };

/** Packs the names of a file's components, for those that React names without saying where they are. */
export function encodeComponentNames(names: ReadonlyMap<string, string>): Promise<string> {
  const part: Part = { files: [], functions: [], map: [], components: Object.fromEntries(names) };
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
/** Built files to look for a component in that React gave no place for. */
const MAX_NAME_FILES = 5;
const BUILT_FILE = /\.[cm]?js$/i;
/** How the SDKs write where a cause was thrown: "TypeError: x (submit, https://a.co/app.js:1:42)". */
const CAUSE_PLACE = / \((?:([^()]*), )?([^()\s]+):(\d+):(\d+)\)$/;

/** How the React SDK writes a component: "Price (/assets/app.js:1:42)", with "?" for no name. */
const COMPONENT = /^(\S+) \(([^()\s]+):(\d+):(\d+)\)$/;
const COMPONENT_SEPARATOR = ' < ';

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

function readComponents({ context }: BugtrailEvent): { name: string; frame: StackFrame }[] {
  const list = context?.components;
  if (typeof list !== 'string') return [];
  return list.split(COMPONENT_SEPARATOR).map((entry) => {
    const [, name = entry, file, line, column] = COMPONENT.exec(entry) ?? [];
    return { name, frame: file ? { file, line: Number(line), column: Number(column) } : {} };
  });
}

/** Writes the names back without their places, which only served to look the names up. */
function withComponents(event: BugtrailEvent, components: { name: string }[]): BugtrailEvent {
  if (components.length === 0) return event;
  const names = components.map(({ name }) => name).filter((name) => name !== '?');
  return {
    ...event,
    context: { ...event.context, components: names.join(COMPONENT_SEPARATOR) },
  };
}

/**
 * Puts the source's files, lines and function names in place of those of the built files, where
 * source maps were uploaded for the event's release. Everything else stays as it is.
 */
export async function translateEvent(
  event: BugtrailEvent,
  projectId: string,
  storage: StorageAdapter,
  /** The most frames to keep, because R8 mappings can turn one into several. */
  maxStackFrames?: number,
): Promise<BugtrailEvent> {
  // Android and Java names come from R8, not from a JavaScript build.
  if (event.platform === 'android' || event.platform === 'java') {
    return translateR8(event, projectId, storage, maxStackFrames);
  }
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
  const components = readComponents(event);
  const firstComponent = all.length;
  all.push(...components.map(({ frame }) => frame));
  const wanted = all.flatMap((frame, index) => {
    const files = pathEndings(frame.file ?? '');
    if (!frame.line || !frame.column || !BUILT_FILE.test(files.at(-1) ?? '')) return [];
    // Browsers count columns from 1.
    return [{ index, position: { files, line: frame.line, column: frame.column - 1 } }];
  });
  if (!release || wanted.length === 0) return withComponents(event, components);

  // React cannot say where a component is that uses no props and no hooks. It is most likely in one
  // of the files that the others are in.
  const nameFiles = components.some(({ frame }) => !frame.file)
    ? [...new Map(wanted.map(({ position: { files } }) => [files[0], files])).values()]
    : [];
  const namePositions = nameFiles.slice(0, MAX_NAME_FILES).map((files) => ({ files, ...NAMES_AT }));
  const found = await storage.findSourceMapParts({
    projectId,
    release,
    positions: [...wanted.map(({ position }) => position), ...namePositions],
    at: Date.now(),
  });
  const parts = new Map<string, Promise<Part>>();
  const read = (data: string) => {
    const part = parts.get(data) ?? decompress(data).then((text) => JSON.parse(text) as Part);
    parts.set(data, part);
    return part;
  };
  const translated = new Map<number, StackFrame>();
  for (const [i, { index, position }] of wanted.entries()) {
    const data = found[i];
    if (!data) continue;
    const source = lookUp(await read(data), position.line, position.column);
    if (!source) continue;
    translated.set(index, {
      ...(source.function && { function: source.function }),
      file: source.file,
      line: source.line,
      column: source.column + 1,
    });
  }
  const nameLists: Record<string, string>[] = [];
  for (const data of found.slice(wanted.length)) {
    const names = data && (await read(data)).components;
    if (names) nameLists.push(names);
  }
  /** Two files can use one short name for different components. Then it stays as it is. */
  const nameWithoutPlace = (name: string): string => {
    const names = new Set(
      nameLists.flatMap((list) => (Object.hasOwn(list, name) ? [list[name] as string] : [])),
    );
    return names.size === 1 ? ([...names][0] as string) : name;
  };
  const named = withComponents(
    event,
    components.map((component, i) => {
      if (!component.frame.file) return { ...component, name: nameWithoutPlace(component.name) };
      const source = translated.get(firstComponent + i);
      // Code outside any function, such as where the app starts, is no component.
      return source ? { ...component, name: source.function ?? '?' } : component;
    }),
  );
  if (translated.size === 0) return named;

  const root = place && translated.get(firstComponent - 1);
  return {
    ...named,
    error: {
      ...event.error,
      frames: frames.map((frame, i) => (i < MAX_FRAMES && translated.get(i)) || frame),
    },
    ...(root && {
      context: {
        ...named.context,
        cause: `${(cause as string).slice(0, place.index)} (${root.function ? `${root.function}, ` : ''}${root.file}:${root.line}:${root.column})`,
      },
    }),
  };
}
