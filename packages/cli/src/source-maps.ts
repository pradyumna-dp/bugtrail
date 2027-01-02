import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { type AnyNode, type Program, parse } from 'acorn';
import {
  encodeComponentNames,
  encodePart,
  encodeR8Mapping,
  type Mapping,
  NAMES_AT,
} from 'bugtrail-core/source-maps';
import { CliError } from './error.js';

export interface PreparedMap {
  /** Path below the folder, with forward slashes. */
  file: string;
  parts: { line: number; column: number; data: string }[];
}

interface SourceMap {
  version: number;
  mappings: string;
  sources: (string | null)[];
  names?: string[];
  sourceRoot?: string;
  sourcesContent?: (string | null)[];
}

/** A mapping as the build tool wrote it. Lines count from 1 and columns from 0. */
interface Segment {
  line: number;
  column: number;
  /** -1 when the build tool added the code. */
  source: number;
  sourceLine: number;
  sourceColumn: number;
  name: number;
}

/** Small enough to read one quickly, and big enough to need only a few for a stack trace. */
const MAPPINGS_PER_PART = 1000;

/** Reads the mapping.txt that R8 writes for a release build of an Android app. */
export async function readR8Mapping(path: string): Promise<PreparedMap['parts']> {
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new CliError(`There is no file ${path}. Build the release of your app first.`);
  }
  try {
    return await encodeR8Mapping(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new CliError((error as Error).message);
  }
}

/** Reads every built script in a folder that has a source map. */
export async function readSourceMaps(
  folder: string,
): Promise<{ maps: PreparedMap[]; skipped: { file: string; reason: string }[] }> {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new CliError(`There is no folder ${folder}. Build your app first.`);
  }
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /\.[cm]?js$/.test(file) && !/(?:^|\/)node_modules\//.test(file))
    .sort();
  const maps: PreparedMap[] = [];
  const skipped: { file: string; reason: string }[] = [];
  for (const file of files) {
    try {
      const code = readFileSync(join(folder, file), 'utf8');
      const text = findMap(join(folder, file), code);
      if (text === null) continue;
      maps.push({ file, parts: await prepare(file, code, readMap(text), dirname(folder)) });
    } catch (error) {
      skipped.push({ file, reason: (error as Error).message });
    }
  }
  if (maps.length === 0) {
    const why = skipped.map(({ file, reason }) => `\n  ${file}: ${reason}`).join('');
    throw new CliError(
      `There are no usable source maps in ${folder}.${why}\n` +
        "Turn them on in your build tool. In Vite that is build: { sourcemap: 'hidden' }.",
    );
  }
  return { maps, skipped };
}

function findMap(path: string, code: string): string | null {
  const url = /\/\/[#@] ?sourceMappingURL=(\S+)\s*$/.exec(code)?.[1];
  const inline = url && /^data:application\/json[^,]*?(;base64)?,(.*)$/.exec(url);
  if (inline) {
    const [, base64, data = ''] = inline;
    return base64 ? Buffer.from(data, 'base64').toString('utf8') : decodeURIComponent(data);
  }
  const named = url && !/^[a-z][\w+.-]*:/i.test(url) ? join(dirname(path), decodeURI(url)) : null;
  const found = [named, `${path}.map`].find((candidate) => candidate && existsSync(candidate));
  return found ? readFileSync(found, 'utf8') : null;
}

function readMap(text: string): SourceMap {
  let map: Partial<SourceMap> & { sections?: unknown };
  try {
    map = JSON.parse(text) as typeof map;
  } catch {
    throw new Error('its source map is not valid JSON');
  }
  if (map?.sections) throw new Error('source maps with sections are not supported');
  if (map?.version !== 3 || typeof map.mappings !== 'string' || !Array.isArray(map.sources)) {
    throw new Error('its source map is not version 3');
  }
  return map as SourceMap;
}

async function prepare(file: string, code: string, map: SourceMap, project: string) {
  const segments = mapMovedCalls(code, decodeMappings(map.mappings));
  if (segments.length === 0) throw new Error('its source map is empty');
  const sources = map.sources.map((source) => sourcePath(file, map.sourceRoot, source, project));
  const { functions, components } = functionNames(code, segments, map);
  const mappings = segments.map((segment, i): Mapping => {
    const { line, column, source, sourceLine, sourceColumn } = segment;
    const path = sources[source];
    if (!path) return { line, column, source: null };
    const name = functions[i] ?? null;
    return {
      line,
      column,
      source: { file: path, line: sourceLine, column: sourceColumn, function: name },
    };
  });
  const parts: PreparedMap['parts'] = [];
  if (components.size > 0) {
    parts.push({ ...NAMES_AT, data: await encodeComponentNames(components) });
  }
  for (let i = 0; i < mappings.length; i += MAPPINGS_PER_PART) {
    const some = mappings.slice(i, i + MAPPINGS_PER_PART);
    const { line, column } = some[0] as Mapping;
    parts.push({ line, column, data: await encodePart(some) });
  }
  return parts;
}

/**
 * "/src/cart.ts", as a development server would name it, for "../../src/cart.ts". Full paths, such as
 * wrangler writes, are shortened the same way when they are inside `project`.
 */
export function sourcePath(
  file: string,
  root: string | undefined,
  source: string | null,
  project: string,
): string | null {
  if (!source) return null;
  const slashes = (path: string) => path.replaceAll('\\', '/');
  const isFull = (path: string) => /^(?:[a-z][\w+.-]*:|\/)/i.test(path);
  const own = slashes(source);
  const full = root && !isFull(own) ? `${slashes(root).replace(/\/$/, '')}/${own}` : own;

  const local = full.replace(/^file:\/\/(?:\/(?=[a-z]:))?/i, '');
  if (/^(?:[a-z]:)?\//i.test(local)) {
    const path = posix.normalize(local);
    const start = `${slashes(project).replace(/\/$/, '')}/`;
    const isInside = path.toLowerCase().startsWith(start.toLowerCase());
    return isInside ? `/${path.slice(start.length)}` : path;
  }
  const url = /^[a-z][\w+.-]*:\/\/[^/]*(\/.*)$/i.exec(full);
  const path = url?.[1] ?? posix.join(posix.dirname(file), full);
  return `/${posix.normalize(path).replace(/^(?:\.\.?\/|\/)+/, '')}`;
}

/**
 * `total(cart)` can become `function(e){...}(cart)`, or the same with the function in brackets. A
 * stack trace points right after the function, which has no mapping of its own, so it would seem to
 * be the function's last line. This maps it to the first argument, or to what comes next.
 */
function mapMovedCalls(code: string, segments: Segment[]): Segment[] {
  const lines = code.split('\n');
  const call = /\}\)*\(/y;
  return segments.flatMap((segment, i) => {
    const { line, column } = segment;
    const next = segments[i + 1];
    const text = lines[line - 1] ?? '';
    call.lastIndex = column;
    const isMovedCall = next?.line === line && next.column > column + 1 && call.test(text);
    return isMovedCall ? [segment, { ...next, column: column + 1, name: -1 }] : [segment];
  });
}

const DIGITS = new Map(
  [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]),
);

/** Reads the "mappings" text of a source map, sorted by position. */
export function decodeMappings(mappings: string): Segment[] {
  const segments: Segment[] = [];
  let [source, sourceLine, sourceColumn, name] = [0, 0, 0, 0];
  for (const [index, line] of mappings.split(';').entries()) {
    let column = 0;
    const inLine: Segment[] = [];
    for (const text of line.split(',')) {
      if (!text) continue;
      const fields = decodeNumbers(text);
      column += fields[0] ?? 0;
      const mapped = fields.length >= 4;
      source += fields[1] ?? 0;
      sourceLine += fields[2] ?? 0;
      sourceColumn += fields[3] ?? 0;
      name += fields[4] ?? 0;
      inLine.push({
        line: index + 1,
        column,
        source: mapped ? source : -1,
        sourceLine: sourceLine + 1,
        sourceColumn,
        name: fields.length >= 5 ? name : -1,
      });
    }
    inLine.sort((a, b) => a.column - b.column);
    // One by one: a minified line can hold more mappings than a call can take arguments.
    for (const segment of inLine) segments.push(segment);
  }
  return segments;
}

function decodeNumbers(text: string): number[] {
  const numbers: number[] = [];
  let value = 0;
  let shift = 0;
  for (const char of text) {
    const digit = DIGITS.get(char);
    if (digit === undefined) throw new Error('its source map has unreadable mappings');
    value += (digit & 31) * 2 ** shift;
    shift += 5;
    if (digit & 32) continue;
    numbers.push(value % 2 === 1 ? -(value - 1) / 2 : value / 2);
    value = 0;
    shift = 0;
  }
  return numbers;
}

interface FunctionRange {
  start: number;
  end: number;
  name: string | null;
  /** What the build calls it, which is the name that the browser knows. */
  builtName: string | null;
  /** Where the function is in the source, to notice code that was moved into it from elsewhere. */
  source: number;
  firstLine: number;
  lastLine: number;
}

/**
 * The name of the function around each segment, and the source's name for each React component by
 * its name in the build. Source maps do not hold this, so it comes from the built code, with each name
 * looked up in the source.
 */
function functionNames(
  code: string,
  segments: Segment[],
  map: SourceMap,
): { functions: (string | null)[]; components: Map<string, string> } {
  const program = parseCode(code);
  if (!program) return { functions: [], components: new Map() };
  const lineStarts = [0];
  for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const offsets = segments.map(({ line, column }) => (lineStarts[line - 1] ?? 0) + column);
  const at = new Map(offsets.map((offset, i) => [offset, segments[i] as Segment]));
  const contents = new Map<number, string[]>();

  const sourceText = ({ source, sourceLine, sourceColumn }: Segment): string => {
    let lines = contents.get(source);
    if (!lines) {
      lines = (map.sourcesContent?.[source] ?? '').split('\n');
      contents.set(source, lines);
    }
    return lines[sourceLine - 1]?.slice(sourceColumn) ?? '';
  };
  /** The source's name for the identifier at a place in the built code. */
  const originalName = (node: { start: number; end: number }): string => {
    const written = code.slice(node.start, node.end);
    const segment = at.get(node.start);
    if (!segment || segment.source < 0) return written;
    const named = map.names?.[segment.name];
    if (named) return named;
    const text = sourceText(segment);
    const words = /^(?:(?:export|default|async|const|let|var|class|function)\b[\s*]*)*([\w$]+)/;
    return words.exec(text)?.[1] ?? written;
  };

  /** A minifier can move a function to the only place that uses it, or drop the name of a class. */
  const declaredName = (start: number): string | null => {
    const segment = at.get(start);
    const text = segment && segment.source >= 0 ? sourceText(segment) : '';
    return (
      /^(?:(?:export|default|async|abstract)\s+)*(?:function[\s*]+|class\s+(?!extends\b))([\w$]+)/.exec(
        text,
      )?.[1] ?? null
    );
  };

  const functions = findFunctions(program, originalName).map((found): FunctionRange => {
    const name = declaredName(found.start) ?? found.name;
    const first = at.get(found.start) ?? at.get(found.nameStart);
    const last = at.get(found.end - 1);
    const known = first && first.source >= 0;
    return {
      ...found,
      name,
      source: known ? first.source : -1,
      firstLine: known ? first.sourceLine : 0,
      lastLine: known && last?.source === first.source ? last.sourceLine : Number.POSITIVE_INFINITY,
    };
  });
  const components = componentNames(functions);
  functions.sort((a, b) => a.start - b.start || b.end - a.end);

  const open: FunctionRange[] = [];
  let next = 0;
  const around = (segment: Segment, i: number): string | null => {
    const offset = offsets[i] as number;
    for (let f = functions[next]; f && f.start <= offset; f = functions[++next]) open.push(f);
    while (open.length > 0 && (open.at(-1) as FunctionRange).end <= offset) open.pop();
    const inside = open.at(-1);
    if (!inside || segment.source < 0) return null;
    // A minifier can move a small function into its caller, whose name would then be wrong.
    const moved =
      inside.source >= 0 &&
      (inside.source !== segment.source ||
        segment.sourceLine < inside.firstLine ||
        segment.sourceLine > inside.lastLine);
    return moved ? null : inside.name;
  };
  return { functions: segments.map(around), components };
}

/** Components by their name in the build, without the short names that stand for more than one. */
function componentNames(functions: FunctionRange[]): Map<string, string> {
  const names = new Map<string, string | null>();
  for (const { name, builtName } of functions) {
    if (!builtName || !name || !/^[A-Z][\w$]*$/.test(name)) continue;
    const known = names.get(builtName);
    names.set(builtName, known === undefined || known === name ? name : null);
  }
  return new Map(
    [...names].filter((entry): entry is [string, string] => {
      const [builtName, name] = entry;
      return name !== null && name !== builtName;
    }),
  );
}

function parseCode(code: string): Program | null {
  for (const sourceType of ['module', 'script'] as const) {
    try {
      return parse(code, { ecmaVersion: 'latest', sourceType, allowHashBang: true });
    } catch {
      // Tried the other way next. Without names, files and lines are still right.
    }
  }
  return null;
}

type Child = AnyNode & Record<string, unknown>;

/** Every function, and the start of every class, named the way a stack trace in the browser names it. */
function findFunctions(program: Program, originalName: (node: AnyNode) => string) {
  type Named = Pick<FunctionRange, 'start' | 'end' | 'name' | 'builtName'> & { nameStart: number };
  const found: Named[] = [];
  const keyName = (key: AnyNode, computed: boolean) =>
    computed || (key.type !== 'Identifier' && key.type !== 'PrivateIdentifier')
      ? null
      : `${key.type === 'PrivateIdentifier' ? '#' : ''}${key.name}`;

  // A list instead of recursion: minified code can be nested thousands of levels deep.
  const waiting: (Pick<Named, 'name' | 'nameStart' | 'builtName'> & {
    node: Child;
    owner: string | null;
  })[] = [{ node: program as Child, name: null, builtName: null, nameStart: 0, owner: null }];
  for (let item = waiting.pop(); item; item = waiting.pop()) {
    const { node, owner } = item;
    let { name, nameStart, builtName } = item;
    const isClass = node.type === 'ClassDeclaration' || node.type === 'ClassExpression';
    const isFunction =
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression';
    if (isClass || isFunction) {
      const id = (node as { id?: AnyNode | null }).id;
      if (id?.type === 'Identifier') builtName = id.name;
      if (id && !name?.includes('.')) {
        name = originalName(id);
        nameStart = id.start;
      }
    }
    if (isFunction) found.push({ start: node.start, end: node.end, nameStart, name, builtName });
    // React says where a class component is by the word "class" alone.
    if (isClass) found.push({ start: node.start, end: node.start + 1, nameStart, name, builtName });

    for (const [field, value] of Object.entries(node)) {
      for (const child of Array.isArray(value) ? value : [value]) {
        if (!child || typeof (child as Child).type !== 'string') continue;
        const next = {
          node: child as Child,
          name: null as string | null,
          builtName: null as string | null,
          nameStart: child.start,
        };
        let nextOwner = isFunction ? null : owner;
        if (isClass && field === 'body') nextOwner = name;
        if (node.type === 'VariableDeclarator' && field === 'init') {
          if (node.id.type === 'Identifier') {
            next.name = originalName(node.id);
            next.builtName = node.id.name;
          }
          next.nameStart = node.id.start;
        } else if (node.type === 'AssignmentExpression' && field === 'right') {
          const { left } = node;
          if (left.type === 'Identifier') {
            next.name = originalName(left);
            next.builtName = left.name;
          }
          if (left.type === 'MemberExpression') next.name = keyName(left.property, left.computed);
          next.nameStart = left.start;
        } else if (node.type === 'Property' && field === 'value') {
          next.name = keyName(node.key, node.computed);
          next.nameStart = node.key.start;
        } else if (
          (node.type === 'MethodDefinition' || node.type === 'PropertyDefinition') &&
          field === 'value'
        ) {
          const key = keyName(node.key, node.computed);
          next.name = key === 'constructor' ? owner : key && owner ? `${owner}.${key}` : key;
          next.nameStart = node.key.start;
        }
        waiting.push({ ...next, owner: nextOwner });
      }
    }
  }
  return found;
}
