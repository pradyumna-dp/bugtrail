import { connect as connectPlain, type Socket } from 'node:net';
import { connect as connectSecure } from 'node:tls';

export type Reply = string | number | null | Reply[];

/** An error that the server sent. The connection is still good after it. */
export class RedisError extends Error {
  override name = 'RedisError';
}

const TIMEOUT_MS = 10_000;
const MAX_PENDING = 10_000;

/** The place of a reply in what was received, or undefined while some of it is missing. */
function read(buffer: Buffer, at: number): { value: Reply | RedisError; next: number } | undefined {
  const end = buffer.indexOf('\r\n', at);
  if (end < 0) return undefined;
  const line = buffer.toString('utf8', at + 1, end);
  const next = end + 2;
  switch (buffer[at]) {
    case 0x2b: // +
      return { value: line, next };
    case 0x2d: // -
      return { value: new RedisError(line), next };
    case 0x3a: // :
      return { value: Number(line), next };
    case 0x24: {
      // $
      const length = Number(line);
      if (length < 0) return { value: null, next };
      if (buffer.length < next + length + 2) return undefined;
      return { value: buffer.toString('utf8', next, next + length), next: next + length + 2 };
    }
    case 0x2a: {
      // *
      const length = Number(line);
      if (length < 0) return { value: null, next };
      const values: Reply[] = [];
      let place = next;
      for (let i = 0; i < length; i++) {
        const item = read(buffer, place);
        if (!item) return undefined;
        values.push(item.value as Reply);
        place = item.next;
      }
      return { value: values, next: place };
    }
    default:
      throw new Error('This is not a Redis server');
  }
}

interface Waiting {
  resolve(reply: Reply): void;
  reject(error: Error): void;
}

/**
 * One connection that Redis and Valkey understand, with the few things that a queue needs. It connects
 * when it is used, and again after it was lost.
 */
export function redisConnection(address: string) {
  let url: URL | undefined;
  try {
    url = new URL(address);
  } catch {
    // Said below, without the address, which can hold a password.
  }
  if (!url || !/^(rediss?|valkeys?):$/.test(url.protocol) || !url.hostname) {
    throw new Error('The address of Redis has to look like redis://user:password@host:6379');
  }
  const isSecure = url.protocol === 'rediss:' || url.protocol === 'valkeys:';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(url.port || 6379);
  const password = decodeURIComponent(url.password);
  const user = decodeURIComponent(url.username);
  const database = url.pathname.slice(1);

  let current: Promise<(args: string[]) => Promise<Reply>> | undefined;
  let socket: Socket | undefined;

  async function open() {
    const waiting: Waiting[] = [];
    const opened = isSecure
      ? connectSecure({ host, port, servername: host })
      : connectPlain({ host, port });
    socket = opened;
    opened.setNoDelay(true).setKeepAlive(true, 30_000);
    let received: Buffer = Buffer.alloc(0);
    let lost: Error | undefined;

    const lose = (error: Error) => {
      if (lost) return;
      lost = error;
      if (socket === opened) current = undefined;
      opened.destroy();
      for (const one of waiting.splice(0)) one.reject(error);
    };
    opened.on('error', lose);
    opened.on('close', () => lose(new Error('The connection to Redis was lost')));
    // Only while something is waited for: a quiet connection is a good one.
    opened.on('timeout', () => {
      if (waiting.length > 0) lose(new Error('Redis took too long to answer'));
    });
    opened.setTimeout(TIMEOUT_MS);
    opened.on('data', (chunk: Buffer) => {
      received = received.length > 0 ? Buffer.concat([received, chunk]) : chunk;
      try {
        let at = 0;
        for (let reply = read(received, 0); reply; reply = read(received, at)) {
          at = reply.next;
          const { value } = reply;
          const one = waiting.shift();
          if (value instanceof RedisError) one?.reject(value);
          else one?.resolve(value);
          if (at >= received.length) break;
        }
        received = received.subarray(at);
      } catch (error) {
        lose(error as Error);
      }
    });

    const ask = (args: string[]) =>
      new Promise<Reply>((resolve, reject) => {
        if (lost) return reject(lost);
        if (waiting.length >= MAX_PENDING) return reject(new Error('Redis is too slow'));
        waiting.push({ resolve, reject });
        const parts = args.map((arg) => `$${Buffer.byteLength(arg)}\r\n${arg}\r\n`);
        opened.write(`*${args.length}\r\n${parts.join('')}`);
      });
    if (password) await ask(user ? ['AUTH', user, password] : ['AUTH', password]);
    if (database && database !== '0') await ask(['SELECT', database]);
    return ask;
  }

  return {
    async command(...args: (string | number)[]): Promise<Reply> {
      current ??= open().catch((error) => {
        current = undefined;
        socket?.destroy();
        throw error;
      });
      return (await current)(args.map(String));
    },
    close() {
      current = undefined;
      socket?.destroy();
    },
  };
}
