import { type ClaimedJob, type ConsumableQueue, consumeQueue } from 'bugtrail-core';
import type { PostgresDatabase } from 'bugtrail-storage-postgres';

export interface PostgresQueue extends ConsumableQueue {
  /** Tries the jobs again that were given up, and returns how many there are. */
  retryGivenUp(): Promise<number>;
}

/** The clock of the database, so that servers whose clocks differ agree. */
const NOW = '(extract(epoch FROM clock_timestamp()) * 1000)::bigint';
/** Longer than storing one event can take. After this, another server tries it. */
const TAKEN_MS = 5 * 60_000;
const KEEP_GIVEN_UP_MS = 14 * 86_400_000;

/**
 * Queues events in a table of Bugtrail's own Postgres database, so there is nothing else to run. Pass
 * the same database as for `postgresStorage`. Any number of servers can add and take jobs.
 */
export function postgresQueue(db: PostgresDatabase): PostgresQueue {
  interface Row {
    id: number;
    body: string;
    attempts: number;
  }
  const claim = async (limit: number): Promise<ClaimedJob[]> => {
    const rows = await db.rows<Row>(
      `UPDATE bugtrail.queue_jobs SET attempts = attempts + 1, due_at = ${NOW} + $2
       WHERE id IN (
         SELECT id FROM bugtrail.queue_jobs WHERE NOT gave_up AND due_at <= ${NOW}
         ORDER BY due_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       RETURNING id, body, attempts`,
      [limit, TAKEN_MS],
    );
    return rows.map(({ id, body, attempts }) => ({
      receipt: String(id),
      job: JSON.parse(body) as unknown,
      attempts,
    }));
  };

  return {
    async send(jobs) {
      if (jobs.length === 0) return;
      await db.run(
        `INSERT INTO bugtrail.queue_jobs (body, due_at) SELECT body, ${NOW} FROM unnest($1::text[]) body`,
        [jobs.map((job) => JSON.stringify(job))],
      );
    },

    consume: (handle, options) =>
      consumeQueue(
        {
          claim,
          async done({ receipt }) {
            await db.run('DELETE FROM bugtrail.queue_jobs WHERE id = $1', [receipt]);
          },
          async retryLater({ receipt }, delaySeconds) {
            await db.run(`UPDATE bugtrail.queue_jobs SET due_at = ${NOW} + $2 WHERE id = $1`, [
              receipt,
              delaySeconds * 1000,
            ]);
          },
          async giveUp({ receipt }) {
            await db.run('UPDATE bugtrail.queue_jobs SET gave_up = true WHERE id = $1', [receipt]);
            await db.run(
              `DELETE FROM bugtrail.queue_jobs WHERE gave_up AND due_at < ${NOW} - $1::bigint`,
              [KEEP_GIVEN_UP_MS],
            );
          },
        },
        handle,
        options,
      ),

    retryGivenUp: () =>
      db.run(
        `UPDATE bugtrail.queue_jobs SET gave_up = false, attempts = 0, due_at = ${NOW} WHERE gave_up`,
      ),
  };
}
