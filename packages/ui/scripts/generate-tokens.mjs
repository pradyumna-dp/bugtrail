// Turns design/tokens.json, exported from the design system, into CSS variables.
import { readFileSync, writeFileSync } from 'node:fs';

const tokens = JSON.parse(readFileSync(new URL('../design/tokens.json', import.meta.url), 'utf8'));
const colors = tokens.color.tokens;

const resolve = (value, theme) => {
  const alias = /^\{(.+)\}$/.exec(value)?.[1];
  if (!alias) return value;
  return resolve(colors.find((token) => token.name === alias).value[theme], theme);
};
const line = (name, value) => `  --${name}: ${value};\n`;
const themed = (theme) =>
  colors.map((token) => line(token.name, resolve(token.value[theme], theme))).join('') +
  tokens.shadow.tokens.map((token) => line(token.name, token.value[theme])).join('') +
  line('color-scheme', theme).replace('--', '');

const fonts = tokens.type.fonts.map(
  ({ family, file, weight }) =>
    `@font-face {\n  font-family: "${family}";\n  src: url("../${file}") format("woff2");\n` +
    `  font-weight: ${weight};\n  font-display: swap;\n}\n`,
);
const fixed = [...tokens.spacing.tokens, ...tokens.radius.tokens]
  .map((token) => line(token.name, token.value))
  .join('');
const { sans, mono } = tokens.type.families;

writeFileSync(
  new URL('../src/styles/tokens.css', import.meta.url),
  `/* Generated from design/tokens.json by scripts/generate-tokens.mjs. Do not edit. */\n` +
    `${fonts.join('')}\n:root {\n${line('font-sans', sans)}${line('font-mono', mono)}${fixed}}\n\n` +
    `:root,\n[data-theme="light"] {\n${themed('light')}}\n\n[data-theme="dark"] {\n${themed('dark')}}\n`,
);
