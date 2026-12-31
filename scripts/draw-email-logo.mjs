// Turns the logo into the small PNG that goes inside alert emails, because mail programs show no SVG.
// Run "node scripts/draw-email-logo.mjs <path of the sharp package>" after changing the logo.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const sharp = createRequire(import.meta.url)(process.argv[2] ?? 'sharp');
const svg = readFileSync(new URL('../packages/ui/public/favicon.svg', import.meta.url));
// Three times the size it is shown at, for sharp screens.
const png = await sharp(svg, { density: 300 })
  .resize(84, 84)
  .png({ palette: true, colours: 32, compressionLevel: 9 })
  .toBuffer();
writeFileSync(
  new URL('../packages/core/src/email-logo.generated.ts', import.meta.url),
  `// Made by scripts/draw-email-logo.mjs from the logo. Do not edit.
/** The logo as a PNG of 84 by 84, in base64. */
export const EMAIL_LOGO =
  '${png.toString('base64')}';
`,
);
console.log(`${png.length} bytes`);
