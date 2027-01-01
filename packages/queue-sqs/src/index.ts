import { type ClaimedJob, type ConsumableQueue, consumeQueue, type EventJob } from 'bugtrail-core';

/** The parts of `SQS` from `@aws-sdk/client-sqs` that Bugtrail uses. */
export interface SqsClient {
  sendMessageBatch(input: {
    QueueUrl: string;
    Entries: { Id: string; MessageBody: string }[];
  }): Promise<{
    Failed?: { Message?: string | undefined; Code?: string | undefined }[] | undefined;
  }>;
  receiveMessage(
    input: {
      QueueUrl: string;
      MaxNumberOfMessages: number;
      WaitTimeSeconds: number;
      VisibilityTimeout: number;
      MessageSystemAttributeNames: 'ApproximateReceiveCount'[];
    },
    options?: { abortSignal?: AbortSignal },
  ): Promise<{
    Messages?:
      | {
          Body?: string | undefined;
          ReceiptHandle?: string | undefined;
          Attributes?: { ApproximateReceiveCount?: string | undefined } | undefined;
        }[]
      | undefined;
  }>;
  deleteMessage(input: { QueueUrl: string; ReceiptHandle: string }): Promise<unknown>;
  changeMessageVisibility(input: {
    QueueUrl: string;
    ReceiptHandle: string;
    VisibilityTimeout: number;
  }): Promise<unknown>;
}

// What SQS takes in one call. The size has room for what else is in the request.
const MAX_MESSAGES = 10;
const MAX_BYTES = 250_000;
/** Longer than storing one event can take. After this, another server tries it. */
const TAKEN_SECONDS = 300;
const WAIT_SECONDS = 10;

/**
 * Queues events with Amazon SQS. Pass a client, such as `new SQS({})`, and the address of a standard
 * queue. On Lambda, `toLambdaHandler` takes them out; on a server, `consume` does.
 *
 * When to give up on an event is a setting of the queue: its redrive policy, with a dead-letter queue.
 */
export function sqsQueue(client: SqsClient, queueUrl: string): ConsumableQueue {
  const QueueUrl = queueUrl;
  return {
    async send(jobs) {
      for (const Entries of batches(jobs)) {
        const { Failed = [] } = await client.sendMessageBatch({ QueueUrl, Entries });
        const [first] = Failed;
        if (first) {
          throw new Error(
            `SQS did not take ${Failed.length} of ${Entries.length} events: ${first.Message ?? first.Code}`,
          );
        }
      }
    },

    consume: (handle, options) =>
      consumeQueue(
        {
          async claim(limit, signal): Promise<ClaimedJob[]> {
            const { Messages = [] } = await client.receiveMessage(
              {
                QueueUrl,
                MaxNumberOfMessages: Math.min(limit, MAX_MESSAGES),
                WaitTimeSeconds: WAIT_SECONDS,
                VisibilityTimeout: TAKEN_SECONDS,
                MessageSystemAttributeNames: ['ApproximateReceiveCount'],
              },
              { abortSignal: signal },
            );
            return Messages.map(({ Body = '', ReceiptHandle = '', Attributes }) => ({
              receipt: ReceiptHandle,
              job: parse(Body),
              attempts: Number(Attributes?.ApproximateReceiveCount ?? 1),
            }));
          },
          async done({ receipt }) {
            await client.deleteMessage({ QueueUrl, ReceiptHandle: receipt });
          },
          async retryLater({ receipt }, delaySeconds) {
            await client.changeMessageVisibility({
              QueueUrl,
              ReceiptHandle: receipt,
              VisibilityTimeout: delaySeconds,
            });
          },
        },
        handle,
        // It waited already, inside the request.
        { pollMs: 0, ...options },
      ),
  };
}

/** Something else in the queue fails like any job that cannot be read, and ends up set aside. */
function parse(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function* batches(jobs: readonly EventJob[]) {
  let batch: { Id: string; MessageBody: string }[] = [];
  let bytes = 0;
  for (const job of jobs) {
    // The two characters that JSON leaves as they are and SQS refuses.
    const MessageBody = JSON.stringify(job)
      .replaceAll('\ufffe', '\\ufffe')
      .replaceAll('\uffff', '\\uffff');
    const size = new TextEncoder().encode(MessageBody).byteLength;
    if (batch.length === MAX_MESSAGES || (batch.length > 0 && bytes + size > MAX_BYTES)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push({ Id: String(batch.length), MessageBody });
    bytes += size;
  }
  if (batch.length > 0) yield batch;
}
