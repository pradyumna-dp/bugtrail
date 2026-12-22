import { describe, expect, it } from 'vitest';
import tokens from '../design/tokens.json';

type Theme = 'light' | 'dark';
const colors = new Map(tokens.color.tokens.map(({ name, value }) => [name, value]));

function hex(name: string, theme: Theme): string {
  const value = colors.get(name)?.[theme];
  if (!value) throw new Error(`No colour "${name}"`);
  return value.startsWith('{') ? hex(value.slice(1, -1), theme) : value;
}
function luminance(color: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(one: string, two: string): number {
  const [low = 0, high = 0] = [luminance(one), luminance(two)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

const LAYERS = ['bg', 'panel', 'surface', 'surface-hover', 'sunken'];
const STATUSES = tokens.color.tokens
  .map(({ name }) => name)
  .filter((name) => name.startsWith('status-') && !name.endsWith('-tint'));
const TEXT = [
  ...LAYERS.flatMap((layer) => [
    ['ink', layer],
    ['ink-muted', layer],
  ]),
  ...['bg', 'panel', 'surface', 'brand-tint'].map((layer) => ['brand', layer]),
  ['ink', 'brand-tint'],
  ['ink-muted', 'brand-tint'],
  ['on-brand', 'brand-solid'],
  ['on-brand', 'brand-hover'],
  ['on-danger', 'danger'],
  ...STATUSES.flatMap((status) => [
    [status, 'surface'],
    [status, 'surface-hover'],
    [status, `${status}-tint`],
  ]),
] as [string, string][];
const SHAPES: [string, string][] = [
  ['border-strong', 'surface'],
  ['border-strong', 'panel'],
  ['brand', 'surface'],
  ['chart-volume', 'surface'],
];

describe.each<Theme>(['light', 'dark'])('the %s theme is readable (WCAG AA)', (theme) => {
  it.each(TEXT)('text: %s on %s', (text, layer) => {
    expect(contrast(hex(text, theme), hex(layer, theme))).toBeGreaterThanOrEqual(4.5);
  });
  it.each(SHAPES)('shapes: %s on %s', (shape, layer) => {
    expect(contrast(hex(shape, theme), hex(layer, theme))).toBeGreaterThanOrEqual(3);
  });
});
