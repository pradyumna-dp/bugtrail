import { describe, expect, it, vi } from 'vitest';
import { createBridge } from '../src/bridge.js';

const message = JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'ping' });
const answering = (response: Response) => {
  const send = vi.fn<typeof fetch>(async () => response);
  return { send, forward: createBridge({ url: 'https://e.example.com/', key: 'k', fetch: send }) };
};

describe('bridge', () => {
  it('sends each message with the key and returns the answer on one line', async () => {
    const reply = { jsonrpc: '2.0', id: 7, result: {} };
    const { send, forward } = answering(new Response(JSON.stringify(reply, null, 2)));
    expect(await forward(message)).toBe(JSON.stringify(reply));
    expect(send.mock.calls[0]?.[0]).toBe('https://e.example.com/mcp');
    expect(send.mock.calls[0]?.[1]).toMatchObject({
      body: message,
      headers: { authorization: 'Bearer k' },
    });
  });

  it('says nothing for a notification or an empty line', async () => {
    const { forward } = answering(new Response(null, { status: 202 }));
    expect(await forward('{"jsonrpc":"2.0","method":"notifications/initialized"}')).toBeNull();
    expect(await forward('  ')).toBeNull();
  });

  it('turns a refusal or a lost connection into an error the agent can read', async () => {
    const refused = { error: { code: 'invalid_key', message: 'A valid agent key is required' } };
    const { forward } = answering(new Response(JSON.stringify(refused), { status: 401 }));
    expect(JSON.parse((await forward(message)) ?? '')).toMatchObject({
      id: 7,
      error: { message: 'A valid agent key is required' },
    });
    const lost = createBridge({
      url: 'https://e.example.com',
      key: 'k',
      fetch: async () => {
        throw new Error('no network');
      },
    });
    expect(await lost(message)).toContain('Cannot reach');
    expect(await lost('not json')).toContain('-32700');
  });
});
