/**
 * Translates the short names R8 gives an Android release build, using the mapping.txt it writes.
 * A mapping is stored like a source map: one "file" per release, split into parts by a hash of the
 * class name, so that translating a stack trace reads only the parts it needs.
 */
import { compress, decompress } from './compress.js';
import type { BugtrailEvent, StackFrame } from './event.js';
import type { StorageAdapter } from './storage.js';

/** The name the mapping of a release is stored under, next to its source maps. */
export const R8_FILE = 'mapping.txt';
/**
 * About this much text goes into one part, before it is compressed. Small, because translating a
 * class unpacks its whole part, and the free plan of Cloudflare Workers allows little CPU time.
 */
const PART_SIZE = 8_000;
/** Unpacked parts kept for the next crash, which usually comes from the same classes. */
const KEPT_PARTS = 200;
/** Frames that are looked up. Any after these stay as they are. */
const MAX_FRAMES = 50;

/**
 * One line of the mapping: the lines of the built method it covers, or -1 for all of them, the
 * original method, its file, and the original lines when they differ.
 */
type Method = [
  start: number,
  end: number,
  name: string,
  file: number,
  originalStart?: number,
  originalEnd?: number,
];
/** The original name of a class, and its methods by their built names. */
type ClassEntry = [name: string, methods: Record<string, Method[]>];
interface Part {
  files: string[];
  classes: Record<string, ClassEntry>;
}

const unpacked = new Map<string, Part>();

/** A part by its stored text, so that nothing has to be forgotten when a mapping changes. */
async function unpack(data: string): Promise<Part> {
  let part = unpacked.get(data);
  if (part) unpacked.delete(data);
  else part = JSON.parse(await decompress(data)) as Part;
  // Put back at the end, so the one unused the longest is first to go.
  unpacked.set(data, part);
  if (unpacked.size > KEPT_PARTS) unpacked.delete(unpacked.keys().next().value as string);
  return part;
}

const CLASS_LINE = /^([^\s#]\S*) -> (\S+):\s*$/;
const METHOD_LINE =
  /^\s+(?:(\d+):(\d+):)?\S+ ([^\s(]+)\([^)]*\)(?::(\d+)(?::(\d+))?)? -> (\S+)\s*$/;
const SOURCE_FILE = /^# (\{.*"sourceFile".*\})\s*$/;

/** Spreads classes evenly over the parts. FNV-1a. */
export function classHash(name: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    hash = Math.imul(hash ^ name.charCodeAt(i), 0x01000193);
  }
  return hash >>> 0;
}

/** The file a class is in when the mapping does not say: Java's rule. */
const usualFile = (name: string) => `${name.slice(name.lastIndexOf('.') + 1).split('$')[0]}.java`;

function parseMapping(text: string) {
  const files = new Map<string, string>();
  const classes: { built: string; name: string; methods: [string, string, Method][] }[] = [];
  let current: (typeof classes)[number] | undefined;
  for (const line of text.split(/\r?\n/)) {
    const classLine = CLASS_LINE.exec(line);
    if (classLine) {
      const [, name = '', built = ''] = classLine;
      current = { built, name, methods: [] };
      classes.push(current);
      continue;
    }
    if (!current) continue;
    const sourceFile = SOURCE_FILE.exec(line);
    if (sourceFile) {
      const { fileName } = JSON.parse(sourceFile[1] as string) as { fileName?: string };
      if (fileName) files.set(current.name, fileName);
      continue;
    }
    const method = METHOD_LINE.exec(line);
    if (!method) continue;
    const [, start, end, original = '', originalStart, originalEnd, built = ''] = method;
    // A method inlined from another class is written with that class before its name.
    const dot = original.lastIndexOf('.');
    const owner = dot < 0 ? current.name : original.slice(0, dot);
    const entry: Method = [
      start === undefined ? -1 : Number(start),
      end === undefined ? -1 : Number(end),
      `${owner}.${original.slice(dot + 1)}`,
      0,
      ...(originalStart === undefined ? [] : [Number(originalStart)]),
      ...(originalEnd === undefined ? [] : [Number(originalEnd)]),
    ] as Method;
    current.methods.push([built, owner, entry]);
  }
  return { files, classes };
}

/** Packs a mapping.txt for the storage adapter. Throws when it holds no classes. */
export async function encodeR8Mapping(
  text: string,
): Promise<{ line: number; column: number; data: string }[]> {
  const { files, classes } = parseMapping(text);
  if (classes.length === 0) throw new Error('It holds no classes, so it is not an R8 mapping.txt');
  classes.sort((a, b) => classHash(a.built) - classHash(b.built));

  const parts: { line: number; column: number; data: string }[] = [];
  let part: Part = { files: [], classes: {} };
  let fileIndex = new Map<string, number>();
  let size = 0;
  let firstHash = 0;
  let lastHash = -1;
  const close = async () => {
    parts.push({ line: firstHash, column: 0, data: await compress(JSON.stringify(part)) });
    part = { files: [], classes: {} };
    fileIndex = new Map();
    size = 0;
  };
  for (const { built, name, methods } of classes) {
    const hash = classHash(built);
    // Classes with the same hash have to share a part.
    if (size >= PART_SIZE && hash !== lastHash) await close();
    if (size === 0) firstHash = hash;
    lastHash = hash;

    const own: Record<string, Method[]> = Object.create(null) as Record<string, Method[]>;
    for (const [builtMethod, owner, method] of methods) {
      const file = files.get(owner) ?? usualFile(owner);
      let index = fileIndex.get(file);
      if (index === undefined) {
        index = part.files.push(file) - 1;
        fileIndex.set(file, index);
      }
      method[3] = index;
      own[builtMethod] ??= [];
      own[builtMethod].push(method);
    }
    part.classes[built] = [name, own];
    size += built.length + name.length + JSON.stringify(own).length;
  }
  await close();
  return parts;
}

/** The frames one built frame stands for: more than one when R8 had inlined a method. */
function translateFrame(frame: StackFrame, part: Part, entry: ClassEntry, method: string) {
  const [className, methods] = entry;
  const known = Object.hasOwn(methods, method) ? (methods[method] as Method[]) : [];
  const { line } = frame;
  const at = (of: Method[]) => of.filter(([start]) => start >= 0);
  const inRange =
    line === undefined ? [] : at(known).filter(([start, end]) => line >= start && line <= end);
  if (line !== undefined && inRange.length > 0) {
    return inRange.map(([start, , name, file, originalStart, originalEnd]): StackFrame => {
      // Without original lines they stayed as they were; one original line stands for them all.
      const original =
        originalStart === undefined
          ? line
          : originalEnd === undefined || originalEnd === originalStart
            ? originalStart
            : originalStart + line - start;
      return { function: name, file: part.files[file] as string, line: original };
    });
  }
  // Without a line, a name is only certain when every candidate has it.
  const names = new Set(known.map(([, , name]) => name));
  const [only] = known;
  return [
    {
      ...frame,
      function: names.size === 1 && only ? only[2] : `${className}.${method}`,
      ...(names.size === 1 && only && { file: part.files[only[3]] as string }),
    },
  ];
}

/**
 * Puts the original class and method names, files and lines in place of R8's, where a mapping was
 * uploaded for the event's release.
 */
export async function translateR8(
  event: BugtrailEvent,
  projectId: string,
  storage: StorageAdapter,
  maxStackFrames = MAX_FRAMES,
): Promise<BugtrailEvent> {
  const { release } = event;
  if (!release) return event;
  const all = event.error.frames ?? [];
  const frames = all.slice(0, MAX_FRAMES);
  const split = (name: string) => {
    const dot = name.lastIndexOf('.');
    return { className: name.slice(0, dot), method: name.slice(dot + 1) };
  };
  const names = [
    ...new Set([
      event.error.type,
      ...frames.flatMap((frame) => (frame.function ? [split(frame.function).className] : [])),
    ]),
  ].filter(Boolean);
  const found = await storage.findSourceMapParts({
    projectId,
    release,
    positions: names.map((name) => ({ files: [R8_FILE], line: classHash(name), column: 0 })),
    at: Date.now(),
  });
  const parts = new Map<string, Promise<Part>>();
  const classes = new Map<string, { part: Part; entry: ClassEntry }>();
  for (const [i, name] of names.entries()) {
    const data = found[i];
    if (!data) continue;
    const pending = parts.get(data) ?? unpack(data);
    parts.set(data, pending);
    const part = await pending;
    const entry = Object.hasOwn(part.classes, name) ? part.classes[name] : undefined;
    if (entry) classes.set(name, { part, entry });
  }
  if (classes.size === 0) return event;

  const translated = frames.flatMap((frame) => {
    if (!frame.function) return [frame];
    const { className, method } = split(frame.function);
    const known = classes.get(className);
    return known ? translateFrame(frame, known.part, known.entry, method) : [frame];
  });
  return {
    ...event,
    error: {
      ...event.error,
      type: classes.get(event.error.type)?.entry[0] ?? event.error.type,
      frames: [...translated, ...all.slice(MAX_FRAMES)].slice(0, maxStackFrames),
    },
  };
}
