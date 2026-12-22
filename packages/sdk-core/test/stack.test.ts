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

it('reads Node and Cloudflare Workers stacks', () => {
  const stack = `Error: x
    at Object.pay (file:///app/dist/pay.js:3:9)
    at async file:///app/dist/server.js:10:1
    at load (C:\\app\\cart.cjs:7:2)
    at process.processTicksAndRejections (node:internal/process/task_queues:103:5)
    at async Object.fetch (index.js:12:5)
    at worker.mjs:20:3`;
  expect(parseStack(stack)).toEqual([
    { function: 'Object.pay', file: 'file:///app/dist/pay.js', line: 3, column: 9 },
    { file: 'file:///app/dist/server.js', line: 10, column: 1 },
    { function: 'load', file: 'C:\\app\\cart.cjs', line: 7, column: 2 },
    {
      function: 'process.processTicksAndRejections',
      file: 'node:internal/process/task_queues',
      line: 103,
      column: 5,
    },
    { function: 'Object.fetch', file: 'index.js', line: 12, column: 5 },
    { file: 'worker.mjs', line: 20, column: 3 },
  ]);
});

it('copes with anything else', () => {
  expect(parseStack(undefined)).toEqual([]);
  expect(parseStack('no frames here')).toEqual([]);
  expect(parseStack('at f (https://a.co/x.js:1:1)\n'.repeat(80))).toHaveLength(50);
});
