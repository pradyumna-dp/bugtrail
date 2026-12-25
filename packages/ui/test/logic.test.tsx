import { describe, expect, it } from 'vitest';
import { roundUp, shorten } from '../src/components';
import { isOwnFrame, shortFile } from '../src/frames';
import { href } from '../src/router';
import { slotLabels, timeAgo } from '../src/time';

describe('stack frames', () => {
  it.each([
    [{ file: 'https://a.co/assets/cart.js', function: 'submit' }, true],
    [{ file: 'https://a.co/node_modules/react-dom/index.js' }, false],
    [{ file: 'chrome-extension://abc/inject.js' }, false],
    [{ file: 'node:internal/timers' }, false],
    [{ file: 'https://a.co/assets/vendor-4f2a.js' }, false],
    [{ file: 'Cart.kt', function: 'com.example.shop.Cart.add' }, true],
    [{ file: 'Activity.java', function: 'android.app.Activity.performResume' }, false],
    [{ function: 'com.example.Cart$$ExternalSyntheticLambda2.invoke' }, false],
    [{}, false],
  ])('%j belongs to the app: %s', (frame, own) => {
    expect(isOwnFrame(frame)).toBe(own);
  });

  it('shortens file addresses', () => {
    expect(shortFile('https://a.co/src/cart.ts?t=1')).toBe('src/cart.ts');
    expect(shortFile('/app/src/rates.ts')).toBe('/app/src/rates.ts');
  });
});

describe('numbers and times', () => {
  it.each([
    [0, 2],
    [3, 4],
    [13, 14],
    [9, 10],
    [33, 40],
    [101, 150],
    [1200, 1500],
  ])('a chart up to %i ends at %i', (value, top) => {
    expect(roundUp(value)).toBe(top);
  });

  it('shortens axis numbers', () => {
    expect([500, 1500, 1_284_903].map(shorten)).toEqual(['500', '1.5k', '1.3M']);
  });

  it('says how long ago', () => {
    const now = Date.UTC(2026, 0, 10);
    const ago = (ms: number) => timeAgo(now - ms, now);
    expect([5_000, 4 * 60_000, 3 * 3_600_000, 2 * 86_400_000].map(ago)).toEqual([
      'just now',
      '4 min ago',
      '3 h ago',
      '2 d ago',
    ]);
    // A clock that runs ahead must not show the future.
    expect(ago(-60_000)).toBe('just now');
  });

  it('names every slot of a chart', () => {
    const { labels, ticks } = slotLabels('2026-01-01T00:00:00.000Z', 24, 3);
    expect(labels).toHaveLength(3);
    expect(ticks).toEqual(labels);
  });
});

it('escapes what goes into an address', () => {
  expect(href(['p', 'a/b'], new URLSearchParams({ text: 'x&y' }))).toBe('#/p/a%2Fb?text=x%26y');
});
