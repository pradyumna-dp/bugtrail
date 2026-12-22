/** Everything the local queue delivered; the tests run in the same Worker and read it. */
export const received: unknown[] = [];

export default {
  async queue(batch: { messages: { body: unknown }[] }) {
    received.push(...batch.messages.map((message) => message.body));
  },
};
