import { describe, expect, it } from 'vitest';
import type { BugtrailEvent } from '../src/index.js';
import { scrubEvent } from '../src/scrub.js';

const limits = { maxStackFrames: 3, maxTextLength: 200 };

function event(message: string, extra: Partial<BugtrailEvent> = {}): BugtrailEvent {
  return {
    eventId: '3f0c9a52-7d0e-4f0e-9a51-0d6c1b8f2a11',
    timestamp: '2026-12-22T10:00:00Z',
    platform: 'web',
    error: { type: 'Error', message },
    ...extra,
  };
}
const scrubMessage = (message: string) => scrubEvent(event(message), limits).error.message;

describe('default scrub rules', () => {
  it.each([
    ['No user jane.doe+x@example.co.uk here', 'No user [redacted] here'],
    ['GET /u?email=jane%40example.com&page=2', 'GET /u?email=[redacted]&page=2'],
    ['password=hunter2 rejected', 'password=[redacted] rejected'],
    ['{"apiKey":"abc123","ok":1}', '{"apiKey":"[redacted]","ok":1}'],
    ['/cb?access_token=abc.def&x=1', '/cb?access_token=[redacted]&x=1'],
    ['sent Bearer abcdef123456 to api', 'sent Bearer [redacted] to api'],
    ['jwt eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl bad', 'jwt [redacted] bad'],
    ['https://bob:s3cret@db.example.com/x', 'https://[redacted]@db.example.com/x'],
    ['card 4111 1111 1111 1111 declined', 'card [redacted] declined'],
  ])('%s', (input, expected) => {
    expect(scrubMessage(input)).toBe(expected);
  });

  it.each([
    "Cannot read properties of undefined (reading 'total')",
    'order 4111111111111112 not found',
    'Unexpected token \'<\', "<!DOCTYPE"... is not valid JSON',
    'at https://shop.example.com/assets/app.js:10:5',
  ])('leaves ordinary text alone: %s', (text) => {
    expect(scrubMessage(text)).toBe(text);
  });

  it('covers frames, context and tags', () => {
    const scrubbed = scrubEvent(
      event('x', {
        error: { type: 'Error', message: 'x', frames: [{ file: 'https://a.co/x.js?token=abc' }] },
        context: {
          url: 'https://a.co/?token=abc',
          authToken: 'zzz',
          count: 3,
          card: 4111111111111111,
        },
        tags: { owner: 'jane@example.com', team: 'web' },
      }),
      limits,
    );
    expect(scrubbed.error.frames).toEqual([{ file: 'https://a.co/x.js?token=[redacted]' }]);
    expect(scrubbed.context).toEqual({
      url: 'https://a.co/?token=[redacted]',
      authToken: '[redacted]',
      count: 3,
      card: '[redacted]',
    });
    expect(scrubbed.tags).toEqual({ owner: '[redacted]', team: 'web' });
  });
});

describe('scrubEvent', () => {
  it('runs team rules, with the path of each text', () => {
    const rule = (text: string, path: string) =>
      path === 'error.message' ? text.replace(/PAT-\d+/g, '[patient]') : text;
    const scrubbed = scrubEvent(event('PAT-12 failed', { tags: { id: 'PAT-12' } }), limits, [rule]);
    expect(scrubbed.error.message).toBe('[patient] failed');
    expect(scrubbed.tags).toEqual({ id: 'PAT-12' });
  });

  it('cuts long text and deep stacks, keeping the top frames', () => {
    const frames = [1, 2, 3, 4, 5].map((line) => ({ line }));
    const scrubbed = scrubEvent(
      event('', { error: { type: 'Error', message: 'a '.repeat(500), frames } }),
      limits,
    );
    expect(scrubbed.error.message).toHaveLength(200);
    expect(scrubbed.error.frames).toEqual([{ line: 1 }, { line: 2 }, { line: 3 }]);
  });

  it('does not leave half a secret at the cut', () => {
    const message = `${'x'.repeat(190)} jane.doe@example.com`;
    expect(scrubMessage(message)).not.toContain('jane');
  });

  it('stays fast on hostile text', () => {
    const hostile = [
      'a'.repeat(300_000),
      'eyJaaaaaa-'.repeat(30_000),
      'token'.repeat(60_000),
      '1 '.repeat(150_000),
      '//a:'.repeat(75_000),
      'a@a.'.repeat(75_000),
      'Bearer '.repeat(40_000),
    ];
    const start = performance.now();
    for (const text of hostile)
      scrubEvent(event(text), { maxStackFrames: 1, maxTextLength: 16_384 });
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
