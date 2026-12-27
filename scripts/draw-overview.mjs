// Draws the picture under "How it works" in the README, for light and dark pages.
// Run "node scripts/draw-overview.mjs" after changing what is available.
import { writeFileSync } from 'node:fs';

const SOON = true;
const APPS = [
  ['Web and React'],
  ['Node.js'],
  ['Cloudflare Workers'],
  ['Android'],
  ['iOS', SOON],
  ['Spring Boot, Go, Rust', SOON],
];
const STEPS = [
  'Checks keys and limits',
  'Removes private data',
  'Groups errors into issues',
  'Notices when a bug returns',
];
const VIEWS = [['Dashboard'], ['Command line'], ['API'], ['Coding agents', SOON], ['Alerts', SOON]];
const PLACES = [
  [['Cloudflare Workers'], ['AWS Lambda', SOON]],
  [
    ['Docker', SOON],
    ['Kubernetes', SOON],
    ['Your own servers', SOON],
  ],
];
const DATABASES = [
  [['Cloudflare D1'], ['Postgres', SOON]],
  [
    ['SQLite', SOON],
    ['ClickHouse', SOON],
  ],
];

const THEMES = {
  light: {
    page: '#fafbfc',
    edge: '#e4e7ed',
    card: '#ffffff',
    dashed: '#868d9b',
    ink: '#0f1320',
    muted: '#586073',
    brand: '#2c5bf2',
    trail: '#b9c8fb',
    ready: '#0b7240',
  },
  dark: {
    page: '#0e1014',
    edge: '#252932',
    card: '#16181e',
    dashed: '#6b7282',
    ink: '#f0f2f6',
    muted: '#9da4b3',
    brand: '#3b66f3',
    trail: '#2b3f7d',
    ready: '#4fd690',
  },
};

const WIDTH = 1000;
const HEIGHT = 668;
const CARD = { x: 350, y: 72, width: 300, height: 316 };
const CHIP = 42;

const middle = CARD.y + CARD.height / 2;

/** One name in a rounded box: solid when it works today, dashed when it is coming. */
function chip([label, soon], x, y, width) {
  return `<rect class="${soon ? 'soon' : 'now'}" x="${x + 0.5}" y="${y + 0.5}" width="${width}" height="${CHIP}" rx="11"/>
<circle class="${soon ? 'soon-dot' : 'now-dot'}" cx="${x + 19}" cy="${y + CHIP / 2}" r="4"/>
<text class="${soon ? 'muted' : 'ink'}" x="${x + 33}" y="${y + CHIP / 2 + 5}">${label}</text>`;
}

/** Chips below each other, centred on the card. */
function column(items, x, width) {
  const gap = 11;
  const top = middle - (items.length * (CHIP + gap) - gap) / 2;
  return items.map((item, i) => ({
    y: top + i * (CHIP + gap),
    svg: chip(item, x, top + i * (CHIP + gap), width),
  }));
}

/** A faint line. Dots run along it when both ends work today. */
function trail(path, delay, soon) {
  if (soon) return `<path class="trail later" d="${path}"/>`;
  return `<path class="trail" d="${path}"/><path class="run" style="animation-delay:-${delay}s" d="${path}"/>`;
}

function panel(title, text, rows, x) {
  const width = 468;
  const y = 440;
  const inner = width - 48;
  const chips = rows.flatMap((row, r) => {
    // Longer names get more of the row.
    const wanted = row.map(([label]) => (row.length > 2 ? label.length * 7.6 + 46 : 1));
    const scale = (inner - (row.length - 1) * 10) / wanted.reduce((a, b) => a + b);
    let left = x + 24;
    return row.map((item, i) => {
      const own = Math.round(wanted[i] * scale);
      const svg = chip(item, left, y + 64 + r * (CHIP + 10), own);
      left += own + 10;
      return svg;
    });
  });
  return `<rect class="now" x="${x + 0.5}" y="${y + 0.5}" width="${width - 1}" height="178" rx="18"/>
<text class="title" x="${x + 24}" y="${y + 38}">${title}<tspan class="muted aside" dx="10">${text}</tspan></text>
${chips.join('\n')}`;
}

function draw(c) {
  const apps = column(APPS, 24, 206);
  const views = column(VIEWS, 806, 170);
  const right = CARD.x + CARD.width;
  const bottom = CARD.y + CARD.height;
  const trails = [
    ...apps.map(({ y }, i) =>
      trail(
        `M230 ${y + CHIP / 2}C296 ${y + CHIP / 2} 286 ${middle} ${CARD.x} ${middle}`,
        i * 1.3,
        APPS[i][1],
      ),
    ),
    ...views.map(({ y }, i) =>
      trail(
        `M${right} ${middle}C714 ${middle} 740 ${y + CHIP / 2} 806 ${y + CHIP / 2}`,
        i * 1.1,
        VIEWS[i][1],
      ),
    ),
    trail(`M500 ${bottom}C500 ${bottom + 34} 258 ${bottom + 12} 258 440`, 0.6),
    trail(`M500 ${bottom}C500 ${bottom + 34} 742 ${bottom + 12} 742 440`, 2.2),
  ];
  const steps = STEPS.map((step, i) => {
    const y = CARD.y + 146 + i * 40;
    return `<circle class="number" cx="${CARD.x + 40}" cy="${y}" r="13"/><text class="digit" x="${CARD.x + 40}" y="${y + 4.5}">${i + 1}</text><text class="ink" x="${CARD.x + 66}" y="${y + 5}">${step}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Your apps send errors to Bugtrail, which runs where you want and stores them in your database">
<style>
text{font:500 15px ui-sans-serif,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif}
.ink{fill:${c.ink}}.muted{fill:${c.muted}}
.title{fill:${c.ink};font-size:17px;font-weight:650}.aside{font-size:14px;font-weight:400}
.name{fill:${c.ink};font-size:25px;font-weight:700;letter-spacing:-.5px}
.head{fill:${c.muted};font-size:14px;font-weight:600}
.now{fill:${c.card};stroke:${c.edge}}
.soon{fill:none;stroke:${c.dashed};stroke-opacity:.6;stroke-dasharray:4 4}
.now-dot{fill:${c.ready}}.soon-dot{fill:none;stroke:${c.dashed};stroke-width:1.5}
.card{fill:${c.card};stroke:${c.brand};stroke-width:2}
.number{fill:${c.brand}}.digit{fill:#fff;font-size:13px;font-weight:700;text-anchor:middle}
.trail{fill:none;stroke:${c.trail};stroke-width:2}
.later{stroke-dasharray:4 6}
.run{fill:none;stroke:${c.brand};stroke-width:6;stroke-linecap:round;stroke-dasharray:0 110;stroke-dashoffset:0;opacity:0}
@media (prefers-reduced-motion:no-preference){.run{opacity:1;animation:run 3.6s linear infinite}}
@keyframes run{to{stroke-dashoffset:-110}}
</style>
<rect x=".5" y=".5" width="${WIDTH - 1}" height="${HEIGHT - 1}" rx="24" fill="${c.page}" stroke="${c.edge}"/>
<text class="head" x="24" y="42">Your apps report errors</text>
<text class="head" x="500" y="42" text-anchor="middle">Bugtrail sorts them out</text>
<text class="head" x="976" y="42" text-anchor="end">You see what to fix</text>
${trails.join('\n')}
${apps.map((a) => a.svg).join('\n')}
${views.map((v) => v.svg).join('\n')}
<rect class="card" x="${CARD.x}" y="${CARD.y}" width="${CARD.width}" height="${CARD.height}" rx="24"/>
<g transform="translate(${CARD.x + 26} ${CARD.y + 32}) scale(1.625)"><rect width="32" height="32" rx="8.500" fill="${c.brand}"/><path d="M5 8h1.500C11 8 11.500 16 16 16s5-8 9.500-8H27M5 24h1.500C11 24 11.500 16 16 16s5 8 9.500 8H27M4.500 16h23" fill="none" stroke="#fff" stroke-width="2.600" stroke-linecap="round"/><circle cx="16" cy="16" r="5" fill="#fff"/></g>
<text class="name" x="${CARD.x + 94}" y="${CARD.y + 56}">Bugtrail</text>
<text class="muted aside" x="${CARD.x + 94}" y="${CARD.y + 78}">yours, end to end</text>
${steps.join('\n')}
${panel('Runs where you want', 'cloud, container or server', PLACES, 24)}
${panel('Keeps data where you want', 'your own database', DATABASES, 508)}
<circle class="now-dot" cx="390" cy="643" r="4"/><text class="muted aside" x="402" y="648">Works today</text>
<circle class="soon-dot" cx="516" cy="643" r="4"/><text class="muted aside" x="528" y="648">Coming soon</text>
</svg>
`.replaceAll(/(\.\d)00\b/g, '$1');
}

for (const [name, colors] of Object.entries(THEMES)) {
  const file = new URL(`../docs/images/overview-${name}.svg`, import.meta.url);
  writeFileSync(file, draw(colors));
}
