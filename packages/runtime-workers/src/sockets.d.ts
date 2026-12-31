/** Only the part that is used, without the globals that the Workers types would bring along. */
declare module 'cloudflare:sockets' {
  import type { Connect, MailSocket } from 'bugtrail-core';
  export function connect(...args: Parameters<Connect>): MailSocket;
}
