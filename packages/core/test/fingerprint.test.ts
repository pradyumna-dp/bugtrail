import { describe, expect, it } from 'vitest';
import { culprit, fingerprint, messagePattern, stableFile } from '../src/fingerprint.js';
import type { BugtrailEvent, StackFrame } from '../src/index.js';

const frame: StackFrame = {
  function: 'applyCoupon',
  file: 'https://shop.example.com/assets/checkout-4f2a91bc.js',
  line: 42,
  column: 17,
};

function event(error: Partial<BugtrailEvent['error']> = {}): BugtrailEvent {
  return {
    eventId: '3f0c9a52-7d0e-4f0e-9a51-0d6c1b8f2a11',
    timestamp: '2026-12-22T10:00:00Z',
    platform: 'web',
    error: { type: 'TypeError', message: 'Order 17 failed', frames: [frame], ...error },
  };
}

describe('fingerprint', () => {
  it.each<[string, Partial<BugtrailEvent['error']>]>([
    ['another number in the message', { message: 'Order 98231 failed' }],
    ['the line moved', { frames: [{ ...frame, line: 57, column: 3 }] }],
    [
      'a new build hash and host',
      { frames: [{ ...frame, file: 'https://cdn.example.com/assets/checkout-99aa01ff.js?v=2' }] },
    ],
    [
      'a script frame below the app',
      { frames: [frame, { file: '<anonymous>', line: 1, column: 85 }] },
    ],
    [
      'another way through a library',
      {
        frames: [
          frame,
          { function: 'renderAgain', file: 'https://a.co/node_modules/react-dom/client.js' },
          { function: 'next', file: 'C:\\shop\\node_modules\\router\\index.js' },
          { function: 'listOnTimeout', file: 'node:internal/timers' },
          { function: 'android.view.View.performClick', file: 'View.java' },
        ],
      },
    ],
    [
      'browser extension frames around the app',
      {
        frames: [
          { function: 'wrapped', file: 'chrome-extension://abcdef/inject.js', line: 1 },
          frame,
          { function: 'hook', file: 'moz-extension://abcdef/content.js', line: 9 },
        ],
      },
    ],
  ])('stays the same with %s', async (_, change) => {
    expect(await fingerprint(event(change))).toBe(await fingerprint(event()));
  });

  it.each<[string, Partial<BugtrailEvent['error']>]>([
    ['another error type', { type: 'RangeError' }],
    ['another message', { message: 'Order 17 expired' }],
    ['another function', { frames: [{ ...frame, function: 'removeCoupon' }] }],
    ['another file', { frames: [{ ...frame, file: '/assets/cart.js' }] }],
    ['no stack', { frames: [] }],
  ])('changes with %s', async (_, change) => {
    expect(await fingerprint(event(change))).not.toBe(await fingerprint(event()));
  });

  it('still tells injected code apart when the stack holds nothing else', async () => {
    const injected = (name: string) =>
      event({ frames: [{ function: name, file: 'chrome-extension://abcdef/inject.js' }] });
    expect(await fingerprint(injected('a'))).not.toBe(await fingerprint(injected('b')));
  });

  it('uses library frames when the stack holds nothing else', async () => {
    const library = (name: string) =>
      event({ frames: [{ function: name, file: '/app/node_modules/pg/client.js' }] });
    expect(await fingerprint(library('a'))).not.toBe(await fingerprint(library('b')));
  });

  it('lets the first matching team rule decide', async () => {
    const rules = [
      () => undefined,
      (e: BugtrailEvent) => (e.error.type === 'NetworkError' ? 'network' : undefined),
    ];
    const a = event({ type: 'NetworkError', message: 'timeout' });
    const b = event({ type: 'NetworkError', message: 'refused' });
    expect(await fingerprint(a, rules)).toBe(await fingerprint(b, rules));
    expect(await fingerprint(event(), rules)).toBe(await fingerprint(event()));
  });
});

describe('messagePattern', () => {
  it.each([
    ['User 3f0c9a52-7d0e-4f0e-9a51-0d6c1b8f2a11 gone', 'User <id> gone'],
    ['commit 4f2a91bcdd missing', 'commit <id> missing'],
    ['GET https://a.co/x/1?y=2 failed with 503', 'GET <url> failed with <n>'],
    ["undefined (reading 'total')", "undefined (reading 'total')"],
  ])('%s', (message, pattern) => {
    expect(messagePattern(message)).toBe(pattern);
  });
});

describe('stableFile', () => {
  it.each([
    ['https://a.co/assets/index-BkH3xQ2a.js', '/assets/index.js'],
    ['https://a.co/assets/index-BkHxQmZa.js', '/assets/index.js'],
    ['https://a.co/main.4f2a91bc.chunk.js#x', '/main.chunk.js'],
    ['https://a.co/checkout-controller.js', '/checkout-controller.js'],
    ['webpack-internal:///./src/cart.ts', '/./src/cart.ts'],
    ['Cart.kt', 'Cart.kt'],
    ['P:\\shop\\src\\orders.ts', 'P:/shop/src/orders.ts'],
  ])('%s', (file, expected) => {
    expect(stableFile(file)).toBe(expected);
  });
});

it('names the place an error was thrown', () => {
  expect(culprit(event())).toBe('applyCoupon (checkout.js)');
  expect(culprit(event({ frames: [{ file: '/a/b.js' }] }))).toBe('b.js');
  const windows = { function: 'getOrder', file: 'P:\\shop\\src\\orders.ts' };
  expect(culprit(event({ frames: [windows] }))).toBe('getOrder (orders.ts)');
  expect(culprit(event({ frames: [] }))).toBeNull();
});
