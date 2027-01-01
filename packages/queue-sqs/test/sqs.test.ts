import type { EventJob } from 'bugtrail-core';
import { runQueueAdapterTests } from 'bugtrail-testkit';
import { afterAll, expect, it, vi } from 'vitest';
import { type SqsClient, sqsQueue } from '../src/index.js';

/** Plays SQS, with its limits. */
function fakeSqs() {
  const messages = new Map<string, { body: string; visibleAt: number; count: number }>();
  const batches: number[] = [];
  const client: SqsClient = {
    async sendMessageBatch({ Entries }) {
      const size = Entries.reduce(
        (sum, { MessageBody }) => sum + Buffer.byteLength(MessageBody),
        0,
      );
      if (Entries.length > 10 || size > 262_144) throw new Error('BatchRequestTooLong');
      if (Entries.some(({ MessageBody }) => /[^\t\n\r\x20-\ufffd]/.test(MessageBody)))
        throw new Error('InvalidMessageContents');
      batches.push(Entries.length);
      for (const { MessageBody } of Entries) {
        messages.set(crypto.randomUUID(), { body: MessageBody, visibleAt: 0, count: 0 });
      }
      return {};
    },
    async receiveMessage({ MaxNumberOfMessages, VisibilityTimeout }, options) {
      if (MaxNumberOfMessages > 10) throw new Error('ReadCountOutOfRange');
      const ready = [...messages]
        .filter(([, message]) => message.visibleAt <= Date.now())
        .slice(0, MaxNumberOfMessages);
      if (ready.length === 0) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 20);
          options?.abortSignal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('Request aborted'));
          });
        });
      }
      return {
        Messages: ready.map(([id, message]) => {
          message.count += 1;
          message.visibleAt = Date.now() + VisibilityTimeout * 1000;
          return {
            Body: message.body,
            ReceiptHandle: id,
            Attributes: { ApproximateReceiveCount: String(message.count) },
          };
        }),
      };
    },
    async deleteMessage({ ReceiptHandle }) {
      messages.delete(ReceiptHandle);
    },
    async changeMessageVisibility({ ReceiptHandle, VisibilityTimeout }) {
      const message = messages.get(ReceiptHandle);
      if (message) message.visibleAt = Date.now() + VisibilityTimeout * 1000;
    },
  };
  return { client, messages, batches };
}
const job = (message: string): EventJob => ({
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
const ADDRESS = 'https://sqs.eu-west-1.amazonaws.com/1/events';

const received: unknown[] = [];
const contract = sqsQueue(fakeSqs().client, ADDRESS);
const consumer = contract.consume(async (one) => void received.push(one));
afterAll(() => consumer.stop());
runQueueAdapterTests({
  name: 'Amazon SQS',
  createQueue: () => ({ queue: contract, received: () => received }),
});

it('stays within the limits of SQS for one call, and sends every character', async () => {
  const { client, batches, messages } = fakeSqs();
  const queue = sqsQueue(client, ADDRESS);
  await queue.send(Array.from({ length: 25 }, () => job('small')));
  await queue.send(Array.from({ length: 5 }, () => job('é'.repeat(50_000))));
  expect(batches).toEqual([10, 10, 5, 2, 2, 1]);
  messages.clear();
  const odd = job('\ufffe \uffff \0 \ud83d');
  await queue.send([odd]);
  expect([...messages.values()].map(({ body }) => JSON.parse(body))).toEqual([odd]);
});

it('fails when SQS refuses some of them', async () => {
  const { client } = fakeSqs();
  client.sendMessageBatch = async () => ({ Failed: [{ Code: 'InternalError' }] });
  await expect(sqsQueue(client, ADDRESS).send([job('x')])).rejects.toThrow('1 of 1 events');
});

it('deletes what was stored, and leaves the rest for later', async () => {
  const { client, messages } = fakeSqs();
  const queue = sqsQueue(client, ADDRESS);
  await queue.send([job('good'), job('bad')]);
  messages.set('foreign', { body: 'not ours', visibleAt: 0, count: 0 });
  const handle = vi.fn(async (one: unknown) => {
    if ((one as EventJob | null)?.event.error.message !== 'good') throw new Error('no');
  });
  const working = queue.consume(handle, { onError: () => {} });
  await vi.waitFor(() => expect(handle).toHaveBeenCalledTimes(3));
  await vi.waitFor(() => expect(messages.size).toBe(2));
  await working.stop();
  for (const { visibleAt } of messages.values()) {
    expect(visibleAt - Date.now()).toBeGreaterThan(25_000);
    expect(visibleAt - Date.now()).toBeLessThan(31_000);
  }
});
