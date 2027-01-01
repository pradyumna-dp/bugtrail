import { toBase64 } from './seal.js';

/** A connection to a mail server, as `connect` from `cloudflare:sockets` makes it. */
export interface MailSocket {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  /** Goes on with encryption. Only for a connection opened with `starttls`. */
  startTls(): MailSocket;
  close(): Promise<void>;
}

/** Opens a connection. Email alerts need one, because `fetch` cannot reach a mail server. */
export type Connect = (
  address: { hostname: string; port: number },
  options: { secureTransport: 'on' | 'starttls'; allowHalfOpen: false },
) => MailSocket | Promise<MailSocket>;

export interface MailServer {
  host: string;
  port: number;
  username: string;
  password: string;
}

/** Part of an email. Its HTML shows it with the address "cid:" and the ID. */
export interface Picture {
  id: string;
  name: string;
  type: string;
  base64: string;
}

export interface Mail {
  from: string;
  to: string[];
  subject: string;
  text: string;
  /** Shown instead of the text where the mail program can. */
  html: string;
  pictures?: Picture[];
}

/** Ports where encryption starts at once. On the others, STARTTLS turns it on, and must work. */
const TLS_PORTS = [465, 2465];
export const MAIL_PORTS = [...TLS_PORTS, 587, 2525, 2587];
const TIMEOUT_MS = 20_000;
const MAX_REPLY = 16_384;

/** What a mail server answered, in words for the person who set it up. */
export class MailError extends Error {
  override name = 'MailError';
}

/**
 * Sends one email, always encrypted on its way to the mail server. Returns the addresses the server
 * refused, if it accepted others.
 */
export async function sendMail(
  connect: Connect,
  server: MailServer,
  mail: Mail,
): Promise<string[]> {
  const refused: string[] = [];
  let socket: MailSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new MailError('The mail server took too long to answer.')),
      TIMEOUT_MS,
    );
  });
  const work = (async () => {
    const isTls = TLS_PORTS.includes(server.port);
    socket = await connect(
      { hostname: server.host, port: server.port },
      { secureTransport: isTls ? 'on' : 'starttls', allowHalfOpen: false },
    );
    let line = open(socket);
    await line.expect(220);
    let features = await line.ask(`EHLO ${domainOf(mail.from)}`, 250);
    if (!isTls) {
      if (!/^STARTTLS\b/im.test(features)) {
        throw new MailError('The mail server offers no encryption on this port. Try port 465.');
      }
      await line.ask('STARTTLS', 220);
      line.release();
      socket = socket.startTls();
      line = open(socket);
      features = await line.ask(`EHLO ${domainOf(mail.from)}`, 250);
    }
    await logIn(line, features, server);
    await line.ask(`MAIL FROM:<${mail.from}>`, 250);
    for (const to of mail.to) {
      try {
        await line.ask(`RCPT TO:<${to}>`, 250, 251);
      } catch (error) {
        refused.push(to);
        // One wrong address must not keep the alert from everyone else.
        if (refused.length === mail.to.length) throw error;
      }
    }
    await line.ask('DATA', 354);
    await line.ask(`${compose(mail)}\r\n.`, 250);
    // The email is accepted by now, whatever happens to the goodbye.
    await line.ask('QUIT', 221).catch(() => {});
  })();
  try {
    await Promise.race([work, timeout]);
    return refused;
  } catch (error) {
    if (error instanceof MailError) throw error;
    throw new MailError('Could not connect to the mail server. Check its name and port.');
  } finally {
    clearTimeout(timer);
    work.catch(() => {});
    await (socket as MailSocket | undefined)?.close().catch(() => {});
  }
}

type Line = ReturnType<typeof open>;

/** Talks SMTP: one command, then an answer of one or more lines that start with a number. */
function open(socket: MailSocket) {
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  const decoder = new TextDecoder();
  let received = '';

  async function expect(...codes: number[]): Promise<string> {
    // The last line of an answer has a space after its number; the others have a dash.
    let end = /^\d{3}(?: .*)?\r?\n/m.exec(received);
    while (!end) {
      const { value, done } = await reader.read();
      if (done) throw new MailError('The mail server closed the connection.');
      received += decoder.decode(value, { stream: true });
      if (received.length > MAX_REPLY) throw new MailError('The mail server said too much.');
      end = /^\d{3}(?: .*)?\r?\n/m.exec(received);
    }
    const answer = received.slice(0, end.index + end[0].length);
    received = received.slice(answer.length);
    if (!codes.includes(Number(end[0].slice(0, 3)))) {
      const words = answer.replace(/\s+/g, ' ').trim().slice(0, 200);
      throw new MailError(`The mail server said: ${words}`);
    }
    return answer.replace(/^\d{3}[- ]?/gm, '');
  }

  return {
    expect,
    async ask(command: string, ...codes: number[]) {
      await writer.write(new TextEncoder().encode(`${command}\r\n`));
      return expect(...codes);
    },
    release() {
      reader.releaseLock();
      writer.releaseLock();
    },
  };
}

async function logIn(line: Line, features: string, { username, password }: MailServer) {
  const ways = /^AUTH[ =](.*)$/im.exec(features)?.[1]?.toUpperCase() ?? '';
  const encode = (text: string) => toBase64(new TextEncoder().encode(text));
  if (/\bPLAIN\b/.test(ways) || !/\bLOGIN\b/.test(ways)) {
    await line.ask(`AUTH PLAIN ${encode(`\0${username}\0${password}`)}`, 235);
    return;
  }
  await line.ask('AUTH LOGIN', 334);
  await line.ask(encode(username), 334);
  await line.ask(encode(password), 235);
}

const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1);

/** Everything but ASCII headers is base64, so no text can end the message or add a header. */
function compose({ from, to, subject, text, html, pictures = [] }: Mail): string {
  const choice = `choice-${crypto.randomUUID()}`;
  const page = `page-${crypto.randomUUID()}`;
  const lines = (base64: string) => base64.replace(/.{76}(?=.)/g, '$&\r\n');
  const part = (boundary: string, type: string, content: string) => [
    `--${boundary}`,
    `Content-Type: ${type}; charset=utf-8`,
    'Content-Transfer-Encoding: base64',
    '',
    lines(toBase64(new TextEncoder().encode(content.replace(/\r?\n/g, '\r\n')))),
  ];
  return [
    `From: Bugtrail <${from}>`,
    `To: ${to.map((address) => `<${address}>`).join(', ')}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${domainOf(from)}>`,
    'Auto-Submitted: auto-generated',
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative;\r\n boundary="${choice}"`,
    '',
    // From the simplest to the one to prefer.
    ...part(choice, 'text/plain', text),
    `--${choice}`,
    `Content-Type: multipart/related;\r\n boundary="${page}"`,
    '',
    ...part(page, 'text/html', html),
    ...pictures.flatMap(({ id, name, type, base64 }) => [
      `--${page}`,
      `Content-Type: ${type}; name="${name}"`,
      'Content-Transfer-Encoding: base64',
      `Content-ID: <${id}>`,
      `Content-Disposition: inline; filename="${name}"`,
      '',
      lines(base64),
    ]),
    `--${page}--`,
    `--${choice}--`,
  ].join('\r\n');
}

/** As encoded words of at most 75 characters, none of which cuts a character in two. */
function encodeHeader(text: string): string {
  const words: string[] = [];
  let word = '';
  for (const char of text.replace(/\s+/g, ' ')) {
    if (new TextEncoder().encode(word + char).length > 42) {
      words.push(word);
      word = '';
    }
    word += char;
  }
  words.push(word);
  return words
    .map((part) => `=?utf-8?B?${toBase64(new TextEncoder().encode(part))}?=`)
    .join('\r\n ');
}
