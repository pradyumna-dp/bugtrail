import { sha256Hex } from './crypto.js';
import type { Platform } from './event.js';
import { HttpError, readBytesWithLimit } from './http.js';
import {
  decode,
  encodePartialSuccess,
  encodeStatus,
  LOGS,
  ProtobufError,
  TRACES,
} from './protobuf.js';
import { parseStack } from './stack.js';

/**
 * Takes errors from OpenTelemetry: log records and the events of spans, as protobuf or JSON. Everything
 * in them that is no error is accepted and forgotten, because Bugtrail keeps errors only.
 */

export type Signal = 'logs' | 'traces';
export const OTLP_PATHS: Record<string, Signal> = {
  '/otlp/v1/logs': 'logs',
  '/otlp/v1/traces': 'traces',
};

const PROTOBUF = 'application/x-protobuf';
const isJson = (request: Request) =>
  /^application\/json\b/i.test(request.headers.get('content-type') ?? '');

/** ERROR, on the scale from 1 to 24. */
const ERROR_SEVERITY = 17;
/** From the event schema, which refuses more. */
const MAX_CONTEXT = 50;

type Values = Map<string, unknown>;

/** One error, before it is checked like any other event. */
export type Candidate = Record<string, unknown>;

export async function readOtlp(
  request: Request,
  signal: Signal,
  maxBytes: number,
): Promise<Candidate[]> {
  const body = unpacked(request);
  const bytes = await readBytesWithLimit(body, maxBytes).catch((error) => {
    if (error instanceof HttpError || body === request) throw error;
    throw new HttpError(400, 'invalid_gzip', 'The body is not valid gzip');
  });
  let message: unknown;
  try {
    message = isJson(request)
      ? JSON.parse(new TextDecoder().decode(bytes))
      : decode(bytes, signal === 'logs' ? LOGS : TRACES);
  } catch (error) {
    if (!(error instanceof ProtobufError || error instanceof SyntaxError)) throw error;
    throw new HttpError(
      400,
      'invalid_otlp',
      `The body is not valid OTLP ${isJson(request) ? 'JSON' : 'protobuf'}`,
    );
  }
  const found = [...(signal === 'logs' ? logErrors(message) : spanErrors(message))];
  const events = await Promise.all(found.map(toEvent));
  // One error that several spans saw on its way up is still one.
  const seen = new Set<string>();
  return events.filter((event, index) => {
    const { traceId, type, message, stack } = found[index] as Found;
    const same = JSON.stringify([traceId, type, message, stack]);
    if (traceId && seen.has(same)) return false;
    seen.add(same);
    return event;
  });
}

/** The answer that OpenTelemetry expects, also when some errors could not be taken. */
export function otlpResponse(
  request: Request,
  rejected: number,
  problem: string | undefined,
  headers: Record<string, string>,
): Response {
  const field = new URL(request.url).pathname.endsWith('/logs')
    ? 'rejectedLogRecords'
    : 'rejectedSpans';
  const common = { ...headers, 'cache-control': 'no-store' };
  if (isJson(request)) {
    const body = problem
      ? { partialSuccess: { [field]: String(rejected), errorMessage: problem } }
      : {};
    return Response.json(body, { headers: common });
  }
  return new Response(problem ? encodePartialSuccess(rejected, problem) : null, {
    headers: { ...common, 'content-type': PROTOBUF },
  });
}

export function otlpErrorResponse(
  request: Request,
  error: HttpError,
  headers: Record<string, string>,
): Response {
  const all = { ...headers, ...error.headers, 'cache-control': 'no-store' };
  if (isJson(request)) {
    return Response.json({ message: error.message }, { status: error.status, headers: all });
  }
  return new Response(encodeStatus(error.message), {
    status: error.status,
    headers: { ...all, 'content-type': PROTOBUF },
  });
}

/** The limit applies to what comes out, so that a small body cannot become a huge one. */
function unpacked(request: Request): Request {
  const encoding = (request.headers.get('content-encoding') ?? 'identity').trim().toLowerCase();
  if (encoding === 'identity' || encoding === '') return request;
  if (encoding !== 'gzip') {
    throw new HttpError(415, 'unsupported_encoding', 'Only gzip is supported, or no compression');
  }
  if (!request.body) return request;
  const body = request.body.pipeThrough(
    new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
  );
  return new Request(request.url, { method: 'POST', body, duplex: 'half' } as RequestInit);
}

// Anyone can send anything, so nothing here trusts that a part has the right shape.
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'object' && item !== null) : [];
const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const string = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** An AnyValue as a text, a number or a boolean. Lists and maps become JSON. */
function plain(value: unknown, depth = 0): unknown {
  const any = object(value);
  if (typeof any.stringValue === 'string') return any.stringValue;
  if (typeof any.boolValue === 'boolean') return any.boolValue;
  if (any.intValue !== undefined) return finite(any.intValue);
  if (any.doubleValue !== undefined) return finite(any.doubleValue);
  const isList = any.arrayValue !== undefined;
  if ((!isList && any.kvlistValue === undefined) || depth > 5) return undefined;
  const inner = isList
    ? list(object(any.arrayValue).values).map((item) => plain(item, depth + 1))
    : Object.fromEntries(
        list(object(any.kvlistValue).values).map((pair) => [
          String(pair.key),
          plain(pair.value, depth + 1),
        ]),
      );
  return depth === 0 ? JSON.stringify(inner) : inner;
}
const finite = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

const valuesOf = (attributes: unknown): Values =>
  new Map(
    list(attributes).flatMap(({ key, value }) => {
      const found = plain(value);
      return typeof key === 'string' && found !== undefined ? [[key, found] as const] : [];
    }),
  );

interface Found {
  /** Where it was in the request, so that sending the request again gives the same event ID. */
  place: string;
  time: string;
  traceId: string | undefined;
  type: string | undefined;
  message: string;
  stack: string | undefined;
  /** From the most special to the most general. */
  attributes: Values;
  resource: Values;
}

function* records(message: unknown, resources: string, scopes: string, items: string) {
  let place = 0;
  for (const group of list(object(message)[resources])) {
    const resource = valuesOf(object(group.resource).attributes);
    for (const scope of list(group[scopes])) {
      const scopeName = string(object(scope.scope).name);
      for (const record of list(scope[items]))
        yield { record, resource, scopeName, place: place++ };
    }
  }
}

function* logErrors(message: unknown): Generator<Found> {
  const all = records(message, 'resourceLogs', 'scopeLogs', 'logRecords');
  for (const { record, resource, scopeName, place } of all) {
    const severity = Number(record.severityNumber ?? 0);
    // A warning with an exception is one that the app expected and dealt with.
    if (severity > 0 && severity < ERROR_SEVERITY) continue;
    const attributes = valuesOf(record.attributes);
    const type = string(attributes.get('exception.type'));
    const exception = string(attributes.get('exception.message'));
    if (severity === 0 && !type && exception === undefined) continue;
    const body = plain(record.body);
    const text = body === undefined ? undefined : String(body);
    if (scopeName) attributes.set('logger', attributes.get('logger') ?? scopeName);
    // What the app said about it, when the exception has a message of its own.
    if (text && exception && text !== exception) attributes.set('log', text);
    yield {
      place: `log ${place}`,
      time: nanos(record.timeUnixNano) ?? nanos(record.observedTimeUnixNano) ?? '0',
      traceId: string(record.traceId),
      type: type ?? string(record.eventName),
      message: exception ?? text ?? '',
      stack: string(attributes.get('exception.stacktrace')),
      attributes,
      resource,
    };
  }
}

function* spanErrors(message: unknown): Generator<Found> {
  const all = records(message, 'resourceSpans', 'scopeSpans', 'spans');
  for (const { record: span, resource, place } of all) {
    const events = list(span.events);
    for (const [index, event] of events.entries()) {
      if (event.name !== 'exception') continue;
      const attributes = valuesOf(event.attributes);
      for (const [name, value] of valuesOf(span.attributes)) {
        if (!attributes.has(name)) attributes.set(name, value);
      }
      if (string(span.name)) attributes.set('span', span.name);
      yield {
        place: `span ${place} ${index}`,
        time: nanos(event.timeUnixNano) ?? '0',
        traceId: string(span.traceId),
        type: string(attributes.get('exception.type')),
        message: string(attributes.get('exception.message')) ?? '',
        stack: string(attributes.get('exception.stacktrace')),
        attributes,
        resource,
      };
    }
  }
}

const nanos = (value: unknown): string | undefined => {
  const text = String(value ?? '');
  return /^\d{1,20}$/.test(text) && text !== '0' ? text : undefined;
};

/** What `telemetry.sdk.language` says, in our words. */
const LANGUAGES: Record<string, Platform> = {
  dotnet: 'dotnet',
  go: 'go',
  java: 'java',
  nodejs: 'node',
  php: 'php',
  python: 'python',
  ruby: 'ruby',
  rust: 'rust',
  swift: 'ios',
  webjs: 'web',
};

/** Told in fields of their own, useless in an issue, or about a person, which Bugtrail asks for first. */
const LEFT_OUT =
  /^(?:exception\.|telemetry\.|service\.(?:name|version|instance\.id)$|deployment\.environment|process\.(?:command|owner|executable\.path|parent_pid|pid)|enduser\.|user\.|client\.|source\.|net\.(?:peer|sock)\.|network\.peer\.|http\.(?:client_ip|request\.header|response\.header)|url\.query$|db\.query\.parameter)/;
/** Addresses whose query often holds something private. The SDKs leave it out too. */
const ADDRESS = /^(?:url\.(?:full|original)|http\.(?:url|target))$/;

async function toEvent(found: Found): Promise<Candidate> {
  const { attributes, resource, time } = found;
  const get = (name: string) => string(attributes.get(name)) ?? string(resource.get(name));
  const language = get('telemetry.sdk.language');
  const isAndroid = resource.has('android.os.api_level') || get('os.name') === 'Android';
  const stack = found.stack === undefined ? undefined : parseStack(found.stack, language);

  const context: [string, string | number | boolean][] = [];
  for (const [name, value] of [...attributes, ...resource]) {
    if (LEFT_OUT.test(name) || context.length >= MAX_CONTEXT || name.length > 200) continue;
    if (context.some(([known]) => known === name)) continue;
    const short = ADDRESS.test(name) ? String(value).replace(/[?#].*$/s, '') : value;
    context.push([name, short as string | number | boolean]);
  }
  const service = get('service.name');
  const release = get('service.version');
  const environment = get('deployment.environment.name') ?? get('deployment.environment');
  const userId = get('enduser.id') ?? get('user.id');
  const traceId = found.traceId?.toLowerCase();
  const type = stack?.type ?? found.type ?? 'Error';
  return {
    eventId: await idOf(found),
    timestamp: new Date(timeOf(time)).toISOString(),
    platform: isAndroid ? 'android' : ((language && LANGUAGES[language]) ?? 'other'),
    ...(release && { release: release.slice(0, 200) }),
    ...(environment && { environment: environment.slice(0, 200) }),
    ...(userId && { userId: userId.slice(0, 200) }),
    ...(traceId && /^(?!0+$)[0-9a-f]{32}$/.test(traceId) && { traceId }),
    error: {
      type: type.slice(0, 200),
      message: stack?.type ? (stack.message ?? '') : found.message,
      ...(stack && stack.frames.length > 0 && { frames: stack.frames }),
    },
    ...(context.length > 0 && { context: Object.fromEntries(context) }),
    // Unknown services have this name in every language.
    ...(service &&
      !service.startsWith('unknown_service') && { tags: { service: service.slice(0, 200) } }),
  };
}

/** In milliseconds. Without a time, or with one that no calendar has, it is now. */
function timeOf(time: string): number {
  const ms = Number(BigInt(time) / 1_000_000n);
  return ms > 0 && ms < 8.64e15 ? ms : Date.now();
}

/** The same when an exporter sends the same request again, so that nothing is counted twice. */
async function idOf({ place, time, traceId, type, message, stack, resource }: Found) {
  // Nothing tells two such events apart, so each counts.
  if (time === '0') return crypto.randomUUID();
  const instance = resource.get('service.instance.id') ?? resource.get('host.name');
  const hash = await sha256Hex(
    JSON.stringify([place, time, traceId, type, message, stack, instance]),
  );
  return hash.slice(0, 32).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12})$/, '$1-$2-8$3-8$4-$5');
}
