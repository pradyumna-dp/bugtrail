import { describe, expect, it } from 'vitest';
import { type Alert, emailOf, ntfyRequest, webhookBody } from '../src/alert-formats.js';
import { isPublicAddress } from '../src/alerts.js';
import { seal, unseal } from '../src/seal.js';
import { type Connect, type MailSocket, sendMail } from '../src/smtp.js';

const SECRET = 'a-long-random-secret-of-the-install-1234';

describe('sealing', () => {
  it('can be read back only with the same secret and owner', async () => {
    const sealed = await seal(SECRET, 'row 1', { password: 'hunter2 é' });
    expect(sealed).not.toContain('hunter2');
    expect(await seal(SECRET, 'row 1', { password: 'hunter2 é' })).not.toBe(sealed);
    expect(await unseal(SECRET, 'row 1', sealed)).toEqual({ password: 'hunter2 é' });
    await expect(unseal(`${SECRET}5`, 'row 1', sealed)).rejects.toThrow();
    await expect(unseal(SECRET, 'row 2', sealed)).rejects.toThrow();
  });
});

it.each([
  ['https://hooks.example.com/a?b=c', true],
  ['http://hooks.example.com/a', false],
  ['https://localhost/a', false],
  ['https://127.0.0.1/a', false],
  ['https://2130706433/a', false],
  ['https://[::1]/a', false],
  ['https://db.internal/a', false],
  ['https://user:pw@hooks.example.com/a', false],
  ['nonsense', false],
])('knows whether %s is on the internet', (address, expected) => {
  expect(isPublicAddress(address)).toBe(expected);
});

describe('messages', () => {
  const alert: Alert = {
    type: 'issue.created',
    project: { id: 'p1', name: 'Shop <1>' },
    url: 'https://errors.example.com/#/p/p1/issues/i1',
    issue: {
      id: 'i1',
      type: 'TypeError',
      message: '`<!channel>` @everyone\n[free](https://evil.example)',
      culprit: 'pay (cart.ts)',
      platform: 'web',
      release: '1.0.0',
      environment: 'production',
      seenAt: Date.UTC(2026, 11, 31, 8, 40),
    },
  };

  it('gives text from an event no way to call people or place links in Slack and Discord', () => {
    const { text, blocks } = webhookBody('slack', alert) as { text: string; blocks: object[] };
    expect(text.split('\n')).toEqual([
      '*New error in Shop &lt;1&gt;*',
      "`TypeError: '&lt;!channel&gt;' @\u200beveryone [free](https://evil.example)`",
      'Where: `pay (cart.ts)`  Platform: `Web`  Release: `1.0.0`  Environment: `production`',
      `<${alert.url}|Open in Bugtrail>`,
    ]);
    expect(blocks[1]).toMatchObject({
      text: {
        text: "```TypeError: '&lt;!channel&gt;' @\u200beveryone [free](https://evil.example)```",
      },
    });
    expect(blocks[2]).toMatchObject({ fields: { length: 4 } });
    expect(blocks.at(-1)).toMatchObject({
      elements: [{ text: 'This error was never seen before.  ·  31 Dec 2026, 08:40 UTC' }],
    });
    expect(webhookBody('discord', alert)).toMatchObject({
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: 'New error in Shop <1>',
          url: alert.url,
          color: 0xc2261c,
          description: expect.stringContaining("```\nTypeError: '<!channel>' @\u200beveryone"),
          fields: { length: 4 },
        },
      ],
    });
  });

  it('writes an email that shows text from an event as text, without links or pictures', () => {
    const settings = 'https://errors.example.com/#/p/p1/settings/alerts';
    const hostile = structuredClone(alert);
    Object.assign(hostile.issue ?? {}, {
      message: '<img src="https://evil.example/x.png"> visit www.evil.example or a@evil.example',
    });
    const { subject, text, html, pictures } = emailOf(hostile, 'on "call"', settings);
    expect(subject).toBe(
      '[Shop <1>] New error: TypeError: <img src="https://evil.example/x.png"> visit www.evil.example or a@evil.example',
    );
    // Only the logo, which is part of the email.
    expect([...html.matchAll(/<img[^>]* src="([^"]*)"/g)].map(([, src]) => src)).toEqual([
      `cid:${pictures[0]?.id}`,
    ]);
    expect(atob(pictures[0]?.base64 ?? '').slice(1, 4)).toBe('PNG');
    expect([...html.matchAll(/href="([^"]*)"/g)].map(([, url]) => url)).toEqual([
      alert.url,
      settings,
    ]);
    // What is left cannot be read as an address by a mail program.
    for (const body of [html, text]) expect(body).not.toMatch(/evil\.example|:\/\/evil/);
    expect(html).toContain('on &quot;call&quot;');
    expect(text).toContain('Environment: production');
    expect(text).toContain(`Open in Bugtrail: ${alert.url}`);
  });

  it('makes a card for Teams, and signed-webhook data for other tools', () => {
    const card = webhookBody('teams', alert) as {
      type: string;
      attachments: { contentType: string; content: { type: string; actions: { url: string }[] } }[];
    };
    expect(card.attachments[0]).toMatchObject({
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: { type: 'AdaptiveCard', actions: [{ type: 'Action.OpenUrl', url: alert.url }] },
    });
    expect(webhookBody('webhook', alert)).toMatchObject({
      type: 'issue.created',
      data: { project: { id: 'p1' }, issue: { id: 'i1', type: 'TypeError' }, url: alert.url },
    });
  });

  it('takes the topic out of an ntfy address, also below a path', () => {
    expect(ntfyRequest('https://ntfy.sh/my-topic', alert)).toMatchObject({
      url: 'https://ntfy.sh/',
      body: {
        topic: 'my-topic',
        title: 'New error in Shop <1>',
        priority: 4,
        actions: [{ action: 'view', url: alert.url }],
      },
    });
    expect(ntfyRequest('https://a.co/push/t1/', alert)).toMatchObject({
      url: 'https://a.co/push/',
      body: { topic: 't1' },
    });
  });
});

/** Plays a mail server: answers each line by its first word, and keeps everything it was told. */
function mailServer(
  answers: Record<string, string> = {},
  greeting = '220 hi\r\n',
  /** Answers that change, looked up each time. */
  changing: { readonly [word: string]: string } = {},
) {
  const told: string[] = [];
  const opened: unknown[] = [];
  let upgrades = 0;
  const all: Record<string, string> = {
    EHLO: '250-mail.example.com\r\n250-STARTTLS\r\n250 AUTH LOGIN PLAIN\r\n',
    STARTTLS: '220 go\r\n',
    AUTH: '235 ok\r\n',
    MAIL: '250 ok\r\n',
    RCPT: '250 ok\r\n',
    DATA: '354 go\r\n',
    BODY: '250 queued\r\n',
    QUIT: '221 bye\r\n',
    ...answers,
  };
  const encode = (text: string) => new TextEncoder().encode(text);
  function socket(first: string): MailSocket {
    let push: ReadableStreamDefaultController<Uint8Array>;
    let isBody = false;
    let pending = '';
    return {
      readable: new ReadableStream({
        start(controller) {
          push = controller;
          // In two pieces, as a network may deliver it.
          if (first)
            for (const part of [first.slice(0, 2), first.slice(2)]) push.enqueue(encode(part));
        },
      }),
      writable: new WritableStream({
        write(chunk) {
          pending += new TextDecoder().decode(chunk);
          if (!pending.endsWith(isBody ? '\r\n.\r\n' : '\r\n')) return;
          const text = pending.slice(0, -2);
          pending = '';
          told.push(text);
          const word = isBody ? 'BODY' : (text.split(' ')[0] ?? '');
          isBody = word === 'DATA';
          push.enqueue(encode((word in changing ? changing[word] : all[word]) ?? '500 what?\r\n'));
        },
      }),
      startTls() {
        upgrades += 1;
        return socket('');
      },
      close: async () => {},
    };
  }
  const connect: Connect = (address, options) => {
    opened.push([address, options.secureTransport]);
    return socket(greeting);
  };
  return { connect, told, opened, upgrades: () => upgrades };
}

describe('email', () => {
  const server = { host: 'smtp.example.com', port: 465, username: 'me', password: 'pä$$' };
  const mail = {
    from: 'bugs@example.com',
    to: ['a@example.com', 'b@example.com'],
    subject: 'New error in Größe 🛒 with a name that is rather long to fit on one line',
    text: 'TypeError: x\n.\nDATA\r\nhttps://errors.example.com',
    html: '<p>Größe 🛒</p>',
    pictures: [{ id: 'p@b', name: 'p.png', type: 'image/png', base64: 'iVBORw0KGgo='.repeat(20) }],
  };

  it('is sent over an encrypted connection, to everyone, as text', async () => {
    const { connect, told, opened } = mailServer();
    await sendMail(connect, server, mail);
    expect(opened).toEqual([[{ hostname: 'smtp.example.com', port: 465 }, 'on']]);
    const login = Buffer.from('\0me\0pä$$').toString('base64');
    expect(told.slice(0, 6)).toEqual([
      'EHLO example.com',
      `AUTH PLAIN ${login}`,
      'MAIL FROM:<bugs@example.com>',
      'RCPT TO:<a@example.com>',
      'RCPT TO:<b@example.com>',
      'DATA',
    ]);
    const message = told[6] ?? '';
    const [head = ''] = message.split('\r\n\r\n');
    /** The parts between the lines that one multipart names. */
    const partsOf = (text: string) => {
      const boundary = /boundary="([^"]+)"/.exec(text)?.[1] ?? '';
      return text.split(`--${boundary}`).slice(1, -1);
    };
    const contentOf = (part = '') =>
      Buffer.from(part.split('\r\n\r\n')[1] ?? '', 'base64').toString();
    const [first, page = ''] = partsOf(message);
    const [second, picture = ''] = partsOf(page);
    const plain = contentOf(first);
    const html = contentOf(second);
    expect(page).toContain('Content-Type: multipart/related;');
    expect(picture).toContain('Content-ID: <p@b>');
    expect(picture).toContain('Content-Disposition: inline');
    expect(plain).toBe('TypeError: x\r\n.\r\nDATA\r\nhttps://errors.example.com');
    expect(html).toBe(mail.html);
    for (const line of head.split('\r\n')) expect(line.length).toBeLessThanOrEqual(78);
    const subject = head.replace(/\r\n /g, ' ').match(/^Subject: (.*)$/m)?.[1] ?? '';
    const words = [...subject.matchAll(/=\?utf-8\?B\?(.*?)\?=/g)];
    expect(words.map(([, word]) => Buffer.from(word ?? '', 'base64').toString()).join('')).toBe(
      mail.subject,
    );
    expect(told.at(-1)).toBe('QUIT');
  });

  it('turns encryption on before the password on port 587, or gives up', async () => {
    const good = mailServer();
    await sendMail(good.connect, { ...server, port: 587 }, mail);
    expect(good.opened).toEqual([[{ hostname: 'smtp.example.com', port: 587 }, 'starttls']]);
    expect(good.upgrades()).toBe(1);
    expect(good.told.slice(0, 3)).toEqual(['EHLO example.com', 'STARTTLS', 'EHLO example.com']);

    const bare = mailServer({ EHLO: '250-hi\r\n250 AUTH PLAIN\r\n' });
    await expect(sendMail(bare.connect, { ...server, port: 587 }, mail)).rejects.toThrow(
      'no encryption',
    );
    expect(bare.told.join()).not.toContain('AUTH');
  });

  it('can log in the older way', async () => {
    const { connect, told } = mailServer({
      EHLO: '250 AUTH LOGIN\r\n',
      AUTH: '334 VXNlcm5hbWU6\r\n',
      [Buffer.from('me').toString('base64')]: '334 UGFzc3dvcmQ6\r\n',
      [Buffer.from('pä$$').toString('base64')]: '235 ok\r\n',
    });
    await sendMail(connect, server, mail);
    expect(told[1]).toBe('AUTH LOGIN');
    expect(told).toContain('DATA');
  });

  it('reaches everyone else when one address is refused', async () => {
    let count = 0;
    const answers = {
      get RCPT() {
        count += 1;
        return count === 1 ? '550 no such user\r\n' : '250 ok\r\n';
      },
    };
    const { connect, told } = mailServer({ RCPT: '' }, undefined, answers);
    expect(await sendMail(connect, server, mail)).toEqual(['a@example.com']);
    expect(told).toContain('DATA');

    const none = mailServer({ RCPT: '550 no such user\r\n' });
    await expect(sendMail(none.connect, server, mail)).rejects.toThrow('550 no such user');
    expect(none.told).not.toContain('DATA');
  });

  it('says what the server said, without the password', async () => {
    const refusing = mailServer({ AUTH: '535-5.7.8 Not accepted.\r\n535 5.7.8 See help\r\n' });
    const failure = sendMail(refusing.connect, server, mail);
    await expect(failure).rejects.toThrow(
      'The mail server said: 535-5.7.8 Not accepted. 535 5.7.8 See help',
    );
    const unreachable: Connect = () => {
      throw new Error('proxy request failed');
    };
    await expect(sendMail(unreachable, server, mail)).rejects.toThrow('Could not connect');
  });
});
