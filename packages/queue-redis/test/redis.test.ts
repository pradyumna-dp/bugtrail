import { createServer, type Socket } from 'node:net';
import type { EventJob } from 'bugtrail-core';
import { runQueueAdapterTests } from 'bugtrail-testkit';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { redisConnection } from '../src/connection.js';
import { type RedisQueue, redisQueue } from '../src/index.js';

/** Addresses of Redis and Valkey servers to test on, with a comma between them. */
const SERVERS = (process.env.BUGTRAIL_TEST_REDIS_URLS ?? '').split(',').filter(Boolean);

const job = (message = 'boom'): EventJob => ({
  version: 1,
  projectId: 'p',
  receivedAt: 1,
  event: {
    eventId: crypto.randomUUID(),
    timestamp: '2026-01-01T00:00:00Z',
    platform: 'node',
    error: { type: 'Error', message },
  },
});

describe.each(SERVERS)('on a real server: %s', (address) => {
  const queues: RedisQueue[] = [];
  const newQueue = () => {
    const prefix = `test-${crypto.randomUUID()}`;
    const queue = redisQueue(address, { prefix });
    queues.push(queue);
    const connection = redisConnection(address);
    const look = async (command: string, key: string, ...more: (string | number)[]) =>
      connection.command(command, `{${prefix}}:${key}`, ...more);
    return { queue, look };
  };
  afterAll(() => {
    for (const queue of queues) queue.close();
  });

  const received: unknown[] = [];
  const { queue: contract } = newQueue();
  let stop: () => Promise<void>;
  beforeAll(() => {
    const consumer = contract.consume(async (one) => void received.push(one), { pollMs: 20 });
    stop = () => consumer.stop();
  });
  afterAll(() => stop());
  runQueueAdapterTests({
    name: 'Redis',
    createQueue: () => ({ queue: contract, received: () => received }),
  });

  it('gives each job to one of several servers, and leaves nothing behind', async () => {
    const { queue, look } = newQueue();
    await queue.send(Array.from({ length: 200 }, () => job()));
    const seen: string[] = [];
    const servers = Array.from({ length: 4 }, () =>
      queue.consume(async (one) => void seen.push((one as EventJob).event.eventId), { pollMs: 20 }),
    );
    await vi.waitFor(() => expect(seen).toHaveLength(200), { timeout: 10_000 });
    await Promise.all(servers.map((server) => server.stop()));
    expect(new Set(seen).size).toBe(200);
    expect(await look('EXISTS', 'jobs')).toBe(0);
    expect(await look('EXISTS', 'tries')).toBe(0);
  });

  it('tries a failed job again later, and puts it aside after many tries', async () => {
    const { queue, look } = newQueue();
    await queue.send([job()]);
    const handle = vi.fn(async () => {
      throw new Error('database down');
    });
    const onError = vi.fn();
    const consumer = queue.consume(handle, { pollMs: 20, onError });
    await vi.waitFor(async () => {
      const due = (await look('ZRANGE', 'due', 0, -1, 'WITHSCORES')) as string[];
      expect(Number(due[1]) - Date.now()).toBeGreaterThan(20_000);
      expect(Number(due[1]) - Date.now()).toBeLessThan(40_000);
    });
    expect(handle).toHaveBeenCalledTimes(1);
    const [id = ''] = (await look('ZRANGE', 'due', 0, -1)) as string[];
    await look('HSET', 'tries', id, 29);
    await look('ZADD', 'due', 0, id);
    await vi.waitFor(async () => expect(await look('ZCARD', 'gave-up')).toBe(1));
    await vi.waitFor(() => expect(String(onError.mock.calls[0])).toContain('after 30 tries'));
    await consumer.stop();
    expect(await look('ZCARD', 'due')).toBe(0);

    expect(await queue.retryGivenUp()).toBe(1);
    const again = queue.consume(async () => {}, { pollMs: 20 });
    await vi.waitFor(async () => expect(await look('EXISTS', 'jobs')).toBe(0));
    await again.stop();
  });
});

describe('the connection', () => {
  const ends: (() => void)[] = [];
  afterEach(() => {
    for (const end of ends.splice(0)) end();
  });
  /** Plays a server that answers each command with the next of these texts. */
  async function server(...answers: (string | null)[]) {
    const asked: string[] = [];
    const sockets: Socket[] = [];
    const listening = createServer((socket) => {
      sockets.push(socket);
      socket.on('error', () => {});
      socket.on('data', (chunk) => {
        asked.push(chunk.toString());
        const answer = answers.shift();
        if (answer === null) socket.destroy();
        // In small pieces, as a network may deliver it.
        else for (const byte of Buffer.from(answer ?? '+OK\r\n')) socket.write(Buffer.from([byte]));
      });
    });
    await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve));
    ends.push(() => {
      for (const socket of sockets) socket.destroy();
      listening.close();
    });
    const { port } = listening.address() as { port: number };
    const open = (user = '', path = '') => {
      const connection = redisConnection(`redis://${user}127.0.0.1:${port}${path}`);
      ends.push(() => connection.close());
      return connection;
    };
    return { asked, open };
  }

  it('reads every kind of reply, also in pieces', async () => {
    const { open, asked } = await server(
      '*3\r\n$4\r\n🐛\r\n:42\r\n*2\r\n$-1\r\n$0\r\n\r\n',
      '-ERR nope\r\n',
      '+fine\r\n',
    );
    const redis = open();
    expect(await redis.command('GET', 'é')).toEqual(['🐛', 42, [null, '']]);
    expect(asked[0]).toBe('*2\r\n$3\r\nGET\r\n$2\r\né\r\n');
    await expect(redis.command('X')).rejects.toThrow('ERR nope');
    expect(await redis.command('X')).toBe('fine');
  });

  it('logs in, and chooses a database', async () => {
    const { open, asked } = await server();
    await open('me:p%40ss@', '/3').command('PING');
    expect(
      asked.map((text) =>
        text
          .replace(/[*$]\d+\r\n/g, '')
          .trim()
          .split('\r\n'),
      ),
    ).toEqual([['AUTH', 'me', 'p@ss'], ['SELECT', '3'], ['PING']]);
  });

  it('connects again after it was lost', async () => {
    const { open } = await server(null, '+back\r\n');
    const redis = open();
    await expect(redis.command('PING')).rejects.toThrow();
    expect(await redis.command('PING')).toBe('back');
  });

  it('fails when there is no server, and hides a wrong address', async () => {
    await expect(redisConnection('redis://127.0.0.1:1').command('PING')).rejects.toThrow();
    expect(() => redisQueue('http://me:secret@host')).toThrow(/^(?!.*secret).*redis:\/\/user/);
  });
});
