import { readdirSync, readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { parseBatch } from '../src/event.js';

const spec = new URL('../../../spec/', import.meta.url);
const load = (path: string): unknown => JSON.parse(readFileSync(new URL(path, spec), 'utf8'));

const ajv = new Ajv2020({ allowUnionTypes: true });
formats.default(ajv);
const matchesSchema = ajv.compile(load('schema/event-batch.schema.json') as object);

function parserAccepts(body: unknown): boolean {
  const batch = parseBatch(body);
  return batch !== null && batch.rejected.length === 0;
}

describe.each([
  ['valid', true],
  ['invalid', false],
])('spec/fixtures/%s', (folder, expected) => {
  it.each(readdirSync(new URL(`fixtures/${folder}/`, spec)))('%s', (file) => {
    const body = load(`fixtures/${folder}/${file}`);
    expect(matchesSchema(body)).toBe(expected);
    expect(parserAccepts(body)).toBe(expected);
  });
});
