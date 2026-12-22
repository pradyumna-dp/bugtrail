import { expect, it } from 'vitest';
import { parseStack } from '../src/stack.js';

it('reads Chrome stacks', () => {
  const stack = `TypeError: Cannot read properties of undefined
    at applyCoupon (https://a.co/assets/x.js:42:17)
    at async Cart.submit (https://a.co/assets/x.js:88:5)
    at new Basket (http://localhost:5173/src/a.ts?t=1:3:9)
    at https://a.co/assets/x.js:90:1
    at Array.map (<anonymous>)`;
  expect(parseStack(stack)).toEqual([
    { function: 'applyCoupon', file: 'https://a.co/assets/x.js', line: 42, column: 17 },
    { function: 'Cart.submit', file: 'https://a.co/assets/x.js', line: 88, column: 5 },
    { function: 'Basket', file: 'http://localhost:5173/src/a.ts?t=1', line: 3, column: 9 },
    { file: 'https://a.co/assets/x.js', line: 90, column: 1 },
  ]);
});

it('reads Firefox and Safari stacks', () => {
  const stack = `applyCoupon@https://a.co/assets/x.js:42:17
@https://a.co/assets/x.js:90:1
`;
  expect(parseStack(stack)).toEqual([
    { function: 'applyCoupon', file: 'https://a.co/assets/x.js', line: 42, column: 17 },
    { file: 'https://a.co/assets/x.js', line: 90, column: 1 },
  ]);
});

it('copes with anything else', () => {
  expect(parseStack(undefined)).toEqual([]);
  expect(parseStack('no frames here')).toEqual([]);
  expect(parseStack('at f (https://a.co/x.js:1:1)\n'.repeat(80))).toHaveLength(50);
});
