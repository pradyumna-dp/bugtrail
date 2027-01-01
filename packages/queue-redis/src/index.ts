import { randomUUID } from 'node:crypto';
import { type ClaimedJob, type ConsumableQueue, consumeQueue } from 'bugtrail-core';
import { type Reply, redisConnection } from './connection.js';

export { RedisError } from './connection.js';

export interface RedisQueueOptions {
  /** Before the names of the keys, for several Bugtrails on one server. Default: bugtrail. */
  prefix?: string;
}

export interface RedisQueue extends ConsumableQueue {
  /** Tries the jobs again that were given up, and returns how many there are. */
  retryGivenUp(): Promise<number>;
  /** Ends the connection. The queue connects again when it is used after this. */
  close(): void;
}

/** Longer than storing one event can take. After this, another server tries it. */
const TAKEN_MS = 5 * 60_000;
const KEEP_GIVEN_UP_MS = 14 * 86_400_000;
/** For one call, so that a large batch does not keep Redis from everything else. */
const MAX_PER_CALL = 50;

// Each script runs as a whole, so no two servers can take the same job. KEYS: when each job is due,
// the jobs, how often each was tried, and those that were given up.
const NOW = "local t = redis.call('TIME') local now = t[1] * 1000 + math.floor(t[2] / 1000) ";
const SEND = `${NOW}
for i = 1, #ARGV, 2 do
  redis.call('HSET', KEYS[2], ARGV[i], ARGV[i + 1])
  redis.call('ZADD', KEYS[1], now, ARGV[i])
end
return #ARGV / 2`;
const CLAIM = `${NOW}
local found = {}
for _, id in ipairs(redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now, 'LIMIT', 0, ARGV[1])) do
  local body = redis.call('HGET', KEYS[2], id)
  if body then
    redis.call('ZADD', KEYS[1], now + ARGV[2], id)
    table.insert(found, { id, body, redis.call('HINCRBY', KEYS[3], id, 1) })
  else
    redis.call('ZREM', KEYS[1], id)
  end
end
return found`;
const DONE = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('HDEL', KEYS[2], ARGV[1])
redis.call('HDEL', KEYS[3], ARGV[1])
return 1`;
const LATER = `${NOW}
return redis.call('ZADD', KEYS[1], 'XX', now + ARGV[2], ARGV[1])`;
const GIVE_UP = `${NOW}
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('HDEL', KEYS[3], ARGV[1])
redis.call('ZADD', KEYS[4], now, ARGV[1])
for _, id in ipairs(redis.call('ZRANGEBYSCORE', KEYS[4], '-inf', now - ARGV[2], 'LIMIT', 0, 100)) do
  redis.call('ZREM', KEYS[4], id)
  redis.call('HDEL', KEYS[2], id)
end
return 1`;
const RETRY = `${NOW}
local ids = redis.call('ZRANGE', KEYS[4], 0, 999)
for _, id in ipairs(ids) do
  redis.call('ZADD', KEYS[1], now, id)
  redis.call('ZREM', KEYS[4], id)
end
return #ids`;

/**
 * Queues events in Redis 6 or newer, or in Valkey. Any number of servers can add and take jobs. The
 * address is `redis://user:password@host:6379`, or `rediss://` with encryption.
 */
export function redisQueue(address: string, options: RedisQueueOptions = {}): RedisQueue {
  const connection = redisConnection(address);
  const prefix = options.prefix ?? 'bugtrail';
  // In braces, so that a cluster keeps all of them on one server.
  const keys = ['due', 'jobs', 'tries', 'gave-up'].map((name) => `{${prefix}}:${name}`);
  const run = (script: string, ...args: (string | number)[]): Promise<Reply> =>
    connection.command('EVAL', script, keys.length, ...keys, ...args);

  return {
    async send(jobs) {
      for (let i = 0; i < jobs.length; i += MAX_PER_CALL) {
        const some = jobs.slice(i, i + MAX_PER_CALL);
        await run(SEND, ...some.flatMap((job) => [randomUUID(), JSON.stringify(job)]));
      }
    },

    consume: (handle, consumeOptions) =>
      consumeQueue(
        {
          async claim(limit): Promise<ClaimedJob[]> {
            const found = (await run(CLAIM, limit, TAKEN_MS)) as [string, string, number][];
            return found.map(([receipt, body, attempts]) => ({
              receipt,
              job: JSON.parse(body) as unknown,
              attempts,
            }));
          },
          async done({ receipt }) {
            await run(DONE, receipt);
          },
          async retryLater({ receipt }, delaySeconds) {
            await run(LATER, receipt, delaySeconds * 1000);
          },
          async giveUp({ receipt }) {
            await run(GIVE_UP, receipt, KEEP_GIVEN_UP_MS);
          },
        },
        handle,
        consumeOptions,
      ),

    async retryGivenUp() {
      let all = 0;
      for (;;) {
        const some = Number(await run(RETRY));
        all += some;
        if (some === 0) return all;
      }
    },

    close: () => connection.close(),
  };
}
