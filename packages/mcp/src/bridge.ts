/** Passes MCP messages between a local agent, one JSON message a line, and Bugtrail over HTTP. */

export interface BridgeOptions {
  /** The address of your Bugtrail, such as https://errors.example.com. */
  url: string;
  /** An agent key. */
  key: string;
  fetch?: typeof fetch;
}

/** The line to write back, or null when the message needs no answer. */
export function createBridge({ url, key, fetch: send = fetch }: BridgeOptions) {
  const endpoint = `${url.replace(/\/+$/, '').replace(/\/mcp$/, '')}/mcp`;

  return async function forward(line: string): Promise<string | null> {
    if (!line.trim()) return null;
    let id: unknown;
    try {
      id = (JSON.parse(line) as { id?: unknown }).id;
    } catch {
      return failure(null, -32700, 'The line is not valid JSON');
    }
    try {
      const response = await send(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${key}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: line,
      });
      if (response.status === 202) return null;
      const text = await response.text();
      const answer = parse(text);
      if (answer?.jsonrpc === '2.0') return JSON.stringify(answer);
      const why = answer?.error?.message ?? `Bugtrail answered ${response.status}`;
      return id === undefined ? null : failure(id, -32000, why);
    } catch (error) {
      const why = `Cannot reach ${endpoint}: ${(error as Error).message}`;
      return id === undefined ? null : failure(id, -32000, why);
    }
  };
}

function parse(text: string): { jsonrpc?: string; error?: { message?: string } } | null {
  try {
    return JSON.parse(text) as { jsonrpc?: string };
  } catch {
    return null;
  }
}

const failure = (id: unknown, code: number, message: string) =>
  JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
