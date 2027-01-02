import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BugtrailEvent, StorageAdapter } from 'bugtrail-core';
import { translateEvent } from 'bugtrail-core/source-maps';
import { build } from 'vite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  decodeMappings,
  type PreparedMap,
  readSourceMaps,
  sourcePath,
} from '../src/source-maps.js';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'bugtrail-maps-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const write = (path: string, text: string) => {
  mkdirSync(join(folder, path, '..'), { recursive: true });
  writeFileSync(join(folder, path), text);
};

/** Stands in for the database. */
const storageOf = (maps: PreparedMap[]) =>
  ({
    findSourceMapParts: async ({ positions }) =>
      positions.map(({ files, line, column }) => {
        const map = maps.find(({ file }) => files.includes(file));
        const before = map?.parts.filter(
          (part) => part.line < line || (part.line === line && part.column <= column),
        );
        return before?.at(-1)?.data ?? null;
      }),
  }) as Partial<StorageAdapter> as StorageAdapter;

async function translate(maps: PreparedMap[], error: Error) {
  const frames = [...(error.stack ?? '').matchAll(/at (?:(\S+) \()?(\S+?):(\d+):(\d+)\)?$/gm)].map(
    ([, name, file, line, column]) => ({
      ...(name && { function: name }),
      file: file as string,
      line: Number(line),
      column: Number(column),
    }),
  );
  const event: BugtrailEvent = {
    eventId: 'e',
    timestamp: '2026-12-25T10:00:00Z',
    platform: 'web',
    release: '1',
    error: { type: 'Error', message: 'x', frames },
  };
  const translated = await translateEvent(event, 'p', storageOf(maps));
  return (translated.error.frames ?? [])
    .filter(({ file }) => file?.startsWith('/src/'))
    .map((frame) => `${frame.function ?? '-'} ${frame.file}:${frame.line}`);
}

const SOURCE = `import { half, priceOf } from './price';

interface Item { price?: number }

/** Called once, so a minifier moves it into its caller. */
function addTax(item: Item): string {
  return priceOf(item) + ' incl. tax';
}

const checkCart = (items: Item[]) => {
  return items.map((item) => addTax(item));
};

class Checkout {
  #items: Item[] = [{}];
  place() {
    return checkCart(this.#items);
  }
}

function handleSubmit() {
  return new Checkout().place();
}

export const handlers = {
  submit: handleSubmit,
  // Used twice, so it stays a function of its own.
  check: checkCart,
  later: async () => {
    await null;
    return half({});
  },
};
`;
const PRICE = `export function priceOf(item: { price?: number }): string {
  try {
    return item.price!.toFixed(2);
  } catch (error) {
    console.debug('no price');
    throw error;
  }
}

export function half(item: { price?: number }): string {
  if (!item) return '';
  return item.price!.toFixed(1);
}
`;

it('finds the source of a real minified build, with function names', async () => {
  write('src/index.ts', SOURCE);
  write('src/price.ts', PRICE);
  await build({
    root: folder,
    configFile: false,
    logLevel: 'silent',
    build: {
      sourcemap: 'hidden',
      minify: true,
      lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'assets/app' },
    },
  });
  const { maps, skipped } = await readSourceMaps(join(folder, 'dist'));
  expect(skipped).toEqual([]);
  expect(maps.map(({ file }) => file)).toEqual(['assets/app.mjs']);

  const { handlers } = (await import(
    /* @vite-ignore */ pathToFileURL(join(folder, 'dist/assets/app.mjs')).href
  )) as {
    handlers: { submit(): void; later(): Promise<void> };
  };
  let thrown = new Error('nothing was thrown');
  try {
    handlers.submit();
  } catch (error) {
    thrown = error as Error;
  }
  expect(await translate(maps, thrown)).toEqual([
    'priceOf /src/price.ts:3',
    'addTax /src/index.ts:7',
    '- /src/index.ts:11',
    'checkCart /src/index.ts:11',
    'Checkout.place /src/index.ts:17',
    'handleSubmit /src/index.ts:22',
  ]);
  const later = await handlers.later().catch((error: Error) => error);
  // Its code is now part of the caller. The caller's name would be wrong here, so there is none.
  expect(await translate(maps, later as Error)).toEqual(['- /src/price.ts:12']);
});

it('names components that React places at their "class" keyword, or not at all', async () => {
  write(
    'src/index.ts',
    `class Base { render() { return ''; } }
export class Cart extends Base {
  state = { open: true };
}
function Home() { return [new Cart()]; }
function About() { return [new Cart(), 1]; }
const Help = () => [new Cart(), 2];
const makePage = () => {
  class Page extends Base {
    constructor() { super(); console.debug('page'); }
  }
  return new Page();
};
export const pages = [makePage(), Home, About, Help, Home, About, Help];
`,
  );
  await build({
    root: folder,
    configFile: false,
    logLevel: 'silent',
    build: {
      sourcemap: 'hidden',
      minify: true,
      lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'app' },
    },
  });
  const { maps } = await readSourceMaps(join(folder, 'dist'));
  const lines = readFileSync(join(folder, 'dist/app.mjs'), 'utf8').split('\n');
  const components = lines.flatMap((line, i) =>
    [...line.matchAll(/\bclass\b/g)].map(({ index }) => `x (/app.mjs:${i + 1}:${index + 1})`),
  );
  const { pages } = (await import(
    /* @vite-ignore */ pathToFileURL(join(folder, 'dist/app.mjs')).href
  )) as { pages: { name: string }[] };
  // React gives only the name of a component that uses no props and no hooks.
  const [home = '', about = '', help = ''] = pages.slice(1).map(({ name }) => name);
  expect([home, about, help]).not.toContain('Home');
  const event: BugtrailEvent = {
    eventId: 'e',
    timestamp: '2026-12-25T10:00:00Z',
    platform: 'web',
    release: '1',
    error: { type: 'Error', message: 'x' },
    context: { components: [...components, home, about, help, 'main'].join(' < ') },
  };
  const { context } = await translateEvent(event, 'p', storageOf(maps));
  const names = String(context?.components).split(' < ');
  expect(names.slice(0, 3).sort()).toEqual(['Base', 'Cart', 'Page']);
  expect(names.slice(3)).toEqual(['Home', 'About', 'Help', 'main']);
});

const MAP = { version: 3, sources: ['../src/a.ts'], names: [], mappings: 'AAAA' };

it('reads maps that are named, inline or next to the file', async () => {
  write('named.js', 'x();\n//# sourceMappingURL=maps/other.map\n');
  write('maps/other.map', JSON.stringify(MAP));
  const inline = Buffer.from(JSON.stringify(MAP)).toString('base64');
  write(
    'inline.mjs',
    `x();\n//# sourceMappingURL=data:application/json;charset=utf-8;base64,${inline}`,
  );
  write('sub/hidden.js', 'x();');
  write('sub/hidden.js.map', JSON.stringify(MAP));
  write('without.js', 'x();');
  const { maps, skipped } = await readSourceMaps(folder);
  expect(maps.map(({ file }) => file)).toEqual(['inline.mjs', 'named.js', 'sub/hidden.js']);
  expect(skipped).toEqual([]);
});

it.each([
  ['../../src/cart.ts', undefined, '/src/cart.ts'],
  ['cart.ts', '../../src/', '/src/cart.ts'],
  ['webpack://shop/./src/cart.ts', undefined, '/src/cart.ts'],
  ['../../node_modules/react/index.js', undefined, '/node_modules/react/index.js'],
  ['P:\\shop\\src\\cart.ts', undefined, '/src/cart.ts'],
  ['../src/cart.ts', 'P:\\shop\\dist', '/src/cart.ts'],
  ['file:///P:/shop/src/cart.ts', 'C:/temp', '/src/cart.ts'],
  ['file:///home/me/cart.ts', undefined, '/home/me/cart.ts'],
  ['P:/other/cart.ts', undefined, 'P:/other/cart.ts'],
])('names the source %s below %s', (source, root, expected) => {
  expect(sourcePath('assets/app.js', root, source, 'p:\\shop')).toBe(expected);
});

it('reads a line with very many mappings', () => {
  const segments = decodeMappings(`AAAA${',CAAC'.repeat(300_000)}`);
  expect(segments).toHaveLength(300_001);
  expect(segments.at(-1)).toMatchObject({ line: 1, column: 300_000, sourceColumn: 300_000 });
});

it('skips a broken map and says why', async () => {
  write('good.js', 'x();');
  write('good.js.map', JSON.stringify(MAP));
  write('bad.js', 'x();');
  write('bad.js.map', '{');
  write('old.js', 'x();');
  write('old.js.map', JSON.stringify({ ...MAP, version: 2 }));
  write('odd.js', 'x();');
  write('odd.js.map', JSON.stringify({ ...MAP, mappings: '???' }));
  write('unparsable.js', 'x(;');
  write('unparsable.js.map', JSON.stringify(MAP));
  const { maps, skipped } = await readSourceMaps(folder);
  expect(maps.map(({ file }) => file)).toEqual(['good.js', 'unparsable.js']);
  expect(skipped).toEqual([
    { file: 'bad.js', reason: 'its source map is not valid JSON' },
    { file: 'odd.js', reason: 'its source map has unreadable mappings' },
    { file: 'old.js', reason: 'its source map is not version 3' },
  ]);
});

it('explains what to do when there is no map', async () => {
  write('a.js', 'x();');
  await expect(readSourceMaps(folder)).rejects.toThrow("sourcemap: 'hidden'");
  await expect(readSourceMaps(join(folder, 'missing'))).rejects.toThrow('Build your app first');
});
