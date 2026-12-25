import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { bugtrail } from '../src/vite.js';

let folder: string;
let server: ViteDevServer;
let origin: string;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'bugtrail-vite-'));
  mkdirSync(join(folder, 'src'));
  writeFileSync(join(folder, 'index.html'), '<script type="module" src="/src/a.ts"></script>');
  const source =
    'interface A {\n  a: number;\n}\n\nexport const fail = (a: A) => {\n  throw a;\n};\n';
  writeFileSync(join(folder, 'src/a.ts'), source);
  server = await createServer({
    root: folder,
    base: '/shop/',
    configFile: false,
    logLevel: 'silent',
    plugins: [bugtrail()],
    server: { port: 0, host: '127.0.0.1' },
  });
  await server.listen();
  origin = new URL(server.resolvedUrls?.local[0] ?? '').origin;
});
afterAll(async () => {
  await server.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

it('answers with the lines of the source', async () => {
  const file = `${origin}/shop/src/a.ts`;
  const code = await (await fetch(file)).text();
  const lines = code.split('\n');
  const line = lines.findIndex((text) => text.includes('throw a')) + 1;
  const column = (lines[line - 1] ?? '').indexOf('throw') + 1;
  expect(line).not.toBe(6);

  const others = [{ file: 'https://b.co/x.js', line: 1, column: 1 }, { function: 'x' }];
  const frames = [
    { function: 'fail', file, line, column },
    { file: `${file}?t=17`, line, column },
  ];
  const response = await fetch(`${origin}/shop/__bugtrail/frames`, {
    method: 'POST',
    body: JSON.stringify([...frames, ...others]),
  });
  expect(await response.json()).toEqual([
    { function: 'fail', file, line: 6, column: 3 },
    { file: `${file}?t=17`, line: 6, column: 3 },
    ...others,
  ]);
  const bad = await fetch(`${origin}/shop/__bugtrail/frames`, { method: 'POST', body: '{' });
  expect(bad.status).toBe(400);
});

it('tells the page where to ask', async () => {
  const page = await (await fetch(`${origin}/shop/`)).text();
  expect(page).toContain('__BUGTRAIL_DEV__');
  expect(page).toContain('"/shop/__bugtrail/frames"');
});
