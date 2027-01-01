import { expect, it, vi } from 'vitest';
import type { BugtrailEvent, StorageAdapter } from '../src/index.js';
import { encodePart, type Mapping, pathEndings, translateEvent } from '../src/source-maps.js';

const at = (line: number, column: number, source: Mapping['source']): Mapping => ({
  line,
  column,
  source,
});
const MAPPINGS = [
  at(1, 0, { file: '/src/a.ts', line: 1, column: 0, function: null }),
  at(1, 40, { file: '/src/cart.ts', line: 18, column: 6, function: 'total' }),
  at(1, 60, null),
  at(1, 70, { file: '/src/a.ts', line: 5, column: 2, function: 'submit' }),
  at(3, 4, { file: '/src/cart.ts', line: 2, column: 0, function: 'total' }),
];

const file = 'https://a.co/assets/index-1a2b3c4d.js?v=1';
const event = (extra: Partial<BugtrailEvent> = {}): BugtrailEvent => ({
  eventId: '3f0c9a52-7d0e-4f0e-9a51-0d6c1b8f2a11',
  timestamp: '2026-12-25T10:00:00Z',
  platform: 'web',
  release: '1.0.0',
  error: {
    type: 'TypeError',
    message: 'x',
    frames: [
      { function: 'aa', file, line: 1, column: 45 },
      { function: 'b', file, line: 1, column: 65 },
      { file, line: 1, column: 71 },
      { function: 'c', file, line: 2, column: 9 },
      { function: 'setTimeout', file: 'node:internal/timers', line: 5, column: 1 },
    ],
  },
  ...extra,
});

function storageWith(data: string | null) {
  const findSourceMapParts = vi.fn<StorageAdapter['findSourceMapParts']>(async ({ positions }) =>
    positions.map(() => data),
  );
  return { findSourceMapParts, storage: { findSourceMapParts } as unknown as StorageAdapter };
}

it('puts the source in place of the built file, and leaves the rest', async () => {
  const { findSourceMapParts, storage } = storageWith(await encodePart(MAPPINGS));
  const { frames } = (await translateEvent(event(), 'p1', storage)).error;
  expect(frames).toEqual([
    { function: 'total', file: '/src/cart.ts', line: 18, column: 7 },
    { function: 'b', file, line: 1, column: 65 },
    { function: 'submit', file: '/src/a.ts', line: 5, column: 3 },
    { function: 'c', file, line: 2, column: 9 },
    { function: 'setTimeout', file: 'node:internal/timers', line: 5, column: 1 },
  ]);
  expect(findSourceMapParts).toHaveBeenCalledOnce();
  expect(findSourceMapParts.mock.calls[0]?.[0]).toMatchObject({
    projectId: 'p1',
    release: '1.0.0',
    positions: [
      { files: ['assets/index-1a2b3c4d.js', 'index-1a2b3c4d.js'], line: 1, column: 44 },
      { column: 64 },
      { column: 70 },
      { column: 8 },
    ],
  });
});

it('translates where the cause was thrown', async () => {
  const { storage } = storageWith(await encodePart(MAPPINGS));
  const cause = `TypeError: bad (value) (aa, ${file}:1:45)`;
  const result = await translateEvent(event({ context: { cause, a: 1 } }), 'p', storage);
  expect(result.context).toEqual({
    a: 1,
    cause: 'TypeError: bad (value) (total, /src/cart.ts:18:7)',
  });
  expect(result.error.frames).toHaveLength(5);
  const plain = await translateEvent(event({ context: { cause: 'no place' } }), 'p', storage);
  expect(plain.context).toEqual({ cause: 'no place' });
});

it('names React components from the source, and leaves out their places', async () => {
  const components =
    'sa (/assets/index-1a2b3c4d.js:1:45) < main < ? (/assets/index-1a2b3c4d.js:1:71) < x (/assets/index-1a2b3c4d.js:1:5)';
  const { storage } = storageWith(await encodePart(MAPPINGS));
  const named = await translateEvent(event({ context: { components, page: 1 } }), 'p1', storage);
  expect(named.context).toEqual({ components: 'total < main < submit', page: 1 });

  const without = await translateEvent(
    event({ context: { components } }),
    'p1',
    storageWith(null).storage,
  );
  expect(without.context).toEqual({ components: 'sa < main < x' });
});

it('changes nothing without a map, and does not ask without a release', async () => {
  const none = storageWith(null);
  expect(await translateEvent(event(), 'p', none.storage)).toEqual(event());
  const { release: _release, ...unreleased } = event();
  none.findSourceMapParts.mockClear();
  expect(await translateEvent(unreleased, 'p', none.storage)).toBe(unreleased);
  expect(none.findSourceMapParts).not.toHaveBeenCalled();
});

it('names a file by every end of its path', () => {
  expect(pathEndings('file:///app/dist/a.js')).toEqual(['app/dist/a.js', 'dist/a.js', 'a.js']);
  expect(pathEndings('C:\\app\\a.js')).toEqual(['C:/app/a.js', 'app/a.js', 'a.js']);
  expect(pathEndings('a.js')).toEqual(['a.js']);
});
