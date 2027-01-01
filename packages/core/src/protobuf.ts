/**
 * Reads the few OpenTelemetry messages that Bugtrail needs, into the shape that their JSON has. Written
 * by hand, because the usual packages are many times larger than the rest of the core.
 */

type Kind = 'string' | 'hex' | 'int' | 'sint64' | 'nano' | 'double' | 'bool' | (() => Message);
/** By field number: the name in JSON, how to read it, and whether there can be several. */
type Message = Record<number, readonly [name: string, kind: Kind, many?: 'many']>;

const ANY: Message = {
  1: ['stringValue', 'string'],
  2: ['boolValue', 'bool'],
  3: ['intValue', 'sint64'],
  4: ['doubleValue', 'double'],
  5: ['arrayValue', () => ({ 1: ['values', () => ANY, 'many'] })],
  6: ['kvlistValue', () => ({ 1: ['values', () => PAIR, 'many'] })],
};
const PAIR: Message = { 1: ['key', 'string'], 2: ['value', () => ANY] };
const RESOURCE: Message = { 1: ['attributes', () => PAIR, 'many'] };
const SCOPE: Message = { 1: ['name', 'string'] };
const LOG: Message = {
  1: ['timeUnixNano', 'nano'],
  2: ['severityNumber', 'int'],
  3: ['severityText', 'string'],
  5: ['body', () => ANY],
  6: ['attributes', () => PAIR, 'many'],
  9: ['traceId', 'hex'],
  10: ['spanId', 'hex'],
  11: ['observedTimeUnixNano', 'nano'],
  12: ['eventName', 'string'],
};
const EVENT: Message = {
  1: ['timeUnixNano', 'nano'],
  2: ['name', 'string'],
  3: ['attributes', () => PAIR, 'many'],
};
const SPAN: Message = {
  1: ['traceId', 'hex'],
  2: ['spanId', 'hex'],
  5: ['name', 'string'],
  9: ['attributes', () => PAIR, 'many'],
  11: ['events', () => EVENT, 'many'],
};
const group = (scopes: string, records: string, record: Message): Message => ({
  1: ['resource', () => RESOURCE],
  2: [scopes, () => ({ 1: ['scope', () => SCOPE], 2: [records, () => record, 'many'] }), 'many'],
});

/** What a request to /v1/logs and to /v1/traces holds. */
export const LOGS: Message = {
  1: ['resourceLogs', () => group('scopeLogs', 'logRecords', LOG), 'many'],
};
export const TRACES: Message = {
  1: ['resourceSpans', () => group('scopeSpans', 'spans', SPAN), 'many'],
};

/** Anyone can send this, and a value may hold values without end. */
const MAX_DEPTH = 24;
const text = new TextDecoder();

export class ProtobufError extends Error {}

export function decode(bytes: Uint8Array, message: Message, depth = 0): Record<string, unknown> {
  if (depth > MAX_DEPTH) throw new ProtobufError('Nested too deeply');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const result: Record<string, unknown> = {};
  let at = 0;

  const varint = (): bigint => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = bytes[at++];
      if (byte === undefined) throw new ProtobufError('Cut off');
      value |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return value;
    }
    throw new ProtobufError('A number is too long');
  };
  const take = (length: number): number => {
    const start = at;
    at += length;
    if (at > bytes.byteLength) throw new ProtobufError('Cut off');
    return start;
  };

  while (at < bytes.byteLength) {
    const tag = Number(varint());
    const field = message[tag >>> 3];
    let value: unknown;
    switch (tag & 7) {
      case 0: {
        const number = varint();
        if (field?.[1] === 'bool') value = number !== 0n;
        else value = Number(field?.[1] === 'sint64' ? BigInt.asIntN(64, number) : number);
        break;
      }
      case 1: {
        const start = take(8);
        // As text, like in JSON, because a time in nanoseconds does not fit into a number.
        if (field?.[1] === 'nano') value = String(view.getBigUint64(start, true));
        else value = view.getFloat64(start, true);
        break;
      }
      case 2: {
        const length = Number(varint());
        const start = take(length);
        if (!field) break;
        const part = bytes.subarray(start, start + length);
        const kind = field[1];
        if (typeof kind === 'function') value = decode(part, kind(), depth + 1);
        else if (kind === 'string') value = text.decode(part);
        else if (kind === 'hex') {
          value = Array.from(part, (byte) => byte.toString(16).padStart(2, '0')).join('');
        }
        break;
      }
      case 5:
        take(4);
        break;
      default:
        throw new ProtobufError('Not protobuf');
    }
    if (!field || value === undefined) continue;
    const [name, , many] = field;
    if (!many) result[name] = value;
    else if (Array.isArray(result[name])) (result[name] as unknown[]).push(value);
    else result[name] = [value];
  }
  return result;
}

function encodeVarint(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  while (rest > 0x7f) {
    bytes.push((rest % 128) | 0x80);
    rest = Math.floor(rest / 128);
  }
  return [...bytes, rest];
}
const encodeText = (field: number, value: string): number[] => {
  const bytes = new TextEncoder().encode(value);
  return [(field << 3) | 2, ...encodeVarint(bytes.length), ...bytes];
};

/** ExportLogsServiceResponse, and that for traces, which has the same numbers. */
export function encodePartialSuccess(rejected: number, message: string): Uint8Array<ArrayBuffer> {
  const inner = [
    ...(rejected > 0 ? [1 << 3, ...encodeVarint(rejected)] : []),
    ...encodeText(2, message),
  ];
  return new Uint8Array([(1 << 3) | 2, ...encodeVarint(inner.length), ...inner]);
}

/** google.rpc.Status, which a client expects when a request failed. */
export const encodeStatus = (message: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(encodeText(2, message));
