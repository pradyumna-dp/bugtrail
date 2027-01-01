import { connect as connectPlain, type Socket } from 'node:net';
import { connect as connectSecure } from 'node:tls';
import type { Connect, MailSocket } from 'bugtrail-core';

/** Lets Bugtrail reach a mail server, for alerts by email. */
export const connectMail: Connect = async ({ hostname, port }, { secureTransport }) => {
  const isSecure = secureTransport === 'on';
  const socket = isSecure
    ? connectSecure({ host: hostname, port, servername: hostname })
    : connectPlain({ host: hostname, port });
  await opened(socket, isSecure ? 'secureConnect' : 'connect');
  return toMailSocket(socket, hostname);
};

function opened(socket: Socket, event: 'connect' | 'secureConnect'): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once(event, () => {
      socket.off('error', reject);
      resolve();
    });
    socket.once('error', reject);
  });
}

function toMailSocket(socket: Socket, hostname: string): MailSocket {
  let isClosed = false;
  let detach = () => {};
  const readable = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const onData = (chunk: Uint8Array) => {
          controller.enqueue(new Uint8Array(chunk));
          socket.pause();
        };
        const finish = (error?: Error) => {
          if (isClosed) return;
          isClosed = true;
          if (error) controller.error(error);
          else controller.close();
        };
        const onEnd = () => finish();
        socket.on('data', onData).on('error', finish).on('end', onEnd).on('close', onEnd).pause();
        // The secure connection takes over the same socket.
        detach = () => {
          socket.off('data', onData).off('end', onEnd).off('close', onEnd);
        };
      },
      pull() {
        socket.resume();
      },
    },
    // Nothing is read ahead, so that nothing is left over when encryption begins.
    { highWaterMark: 0 },
  );
  const writable = new WritableStream<Uint8Array>({
    write: (chunk) =>
      new Promise((resolve, reject) => {
        socket.write(chunk, (error) => (error ? reject(error) : resolve()));
      }),
  });

  return {
    readable,
    writable,
    startTls() {
      detach();
      const secure = connectSecure({ socket, servername: hostname });
      return toMailSocket(secure, hostname);
    },
    async close() {
      socket.destroy();
    },
  };
}
