import { createServer, type Socket } from 'node:net';
import { expect, it } from 'vitest';
import { connectMail } from '../src/index.js';

it('reads only what was asked for, and goes on with encryption on the same connection', async () => {
  const sockets: Socket[] = [];
  const received: string[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => {});
    socket.write('220 hello\r\n');
    socket.on('data', (chunk) => {
      received.push(chunk.toString('latin1'));
      if (received.length === 1) socket.write('220 go ahead\r\n');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const socket = await connectMail(
    { hostname: 'localhost', port },
    { secureTransport: 'starttls', allowHalfOpen: false },
  );
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  expect(await read()).toBe('220 hello\r\n');
  await writer.write(new TextEncoder().encode('STARTTLS\r\n'));
  expect(await read()).toBe('220 go ahead\r\n');
  reader.releaseLock();
  writer.releaseLock();
  const secure = socket.startTls();
  const failed = secure.readable.getReader().read();
  failed.catch(() => {});
  // The first byte of a TLS handshake.
  await expect.poll(() => received[1]?.charCodeAt(0)).toBe(22);
  await secure.close();
  for (const one of sockets) one.destroy();
  server.close();
});

it('fails when there is no server', async () => {
  await expect(
    connectMail(
      { hostname: '127.0.0.1', port: 1 },
      { secureTransport: 'on', allowHalfOpen: false },
    ),
  ).rejects.toThrow();
});
