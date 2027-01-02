// Makes the documentation site in docs/ from the Markdown guides, for GitHub Pages.
// Run "pnpm site" after changing a guide or a README; CI fails when the result is not committed.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import { createHighlighter } from 'shiki';
import { frontPage } from '../site/front.mjs';
import { icon, layout, logoOf, pictureOf } from '../site/layout.mjs';
import { markdownUrl, PAGES, SECTIONS } from '../site/pages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs');
const REPO = 'https://github.com/pradyumna-dp/bugtrail';
const SITE = 'https://pradyumna-dp.github.io/bugtrail/';
const read = (path) => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n');
const write = (path, text) => {
  mkdirSync(dirname(join(OUT, path)), { recursive: true });
  writeFileSync(join(OUT, path), text);
};
export const escapeHtml = (text) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const highlighter = await createHighlighter({
  themes: ['github-light-high-contrast', 'github-dark-default'],
  langs: ['ts', 'tsx', 'sh', 'json', 'toml', 'kotlin', 'powershell'],
});
function codeBlock(code, lang = 'text') {
  const known = highlighter.getLoadedLanguages().includes(lang);
  const html = highlighter.codeToHtml(code.replace(/\n$/, ''), {
    lang: known ? lang : 'text',
    themes: { light: 'github-light-high-contrast', dark: 'github-dark-default' },
    defaultColor: false,
  });
  return `<div class="code">${html}<button type="button" class="copy" data-copy aria-label="Copy the code"></button></div>\n`;
}

/** The same IDs that GitHub gives to headings, so that links work in both places. */
const slugOf = (text) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

/** Leaves out what a README has for GitHub and npm: its banner, and pictures of the dashboard. */
const withoutBanner = (text) =>
  text
    .replace(/<div align="center">[\s\S]*?<\/div>\n/, '')
    .replace(/^> Part of \[Bugtrail\].*\n/m, '')
    .replace(/^## What you see\n+(?=!\[)/m, '')
    .replace(/^!\[.*\]\(.*\/docs\/images\/.*\)\n?/gm, '')
    .replace(/^# .*\n/, '')
    .trim();

const bySource = new Map(PAGES.map((page) => [page.source, page]));
const byPackage = new Map(PAGES.filter((page) => page.npm).map((page) => [page.npm, page]));
const problems = [];
/** Links to check once every page is known: where each one is, and the page and heading it names. */
const checks = [];

/** Leads to a page of the site where there is one, and to GitHub otherwise. */
function resolveLink(href, page) {
  const [path = '', hash] = href.split('#');
  const link = (target) => {
    checks.push({ from: page.source, slug: target.slug, hash });
    return `../${target.slug}/${hash ? `#${hash}` : ''}`;
  };
  if (path === '') return link(page).replace(/^.*#/, '#');
  const npm = /^https:\/\/www\.npmjs\.com\/package\/([\w-]+)$/.exec(path)?.[1];
  if (npm && byPackage.has(npm) && npm !== page.npm) return link(byPackage.get(npm));
  if (path === `${REPO}` && !hash) return href;
  const file = path.startsWith(`${REPO}/blob/main/`)
    ? path.slice(`${REPO}/blob/main/`.length)
    : /^[a-z]+:/i.test(path)
      ? null
      : posix.join(posix.dirname(page.source), path);
  if (file === null) return href;
  if (!existsSync(join(ROOT, file))) problems.push(`${page.source}: ${href} leads nowhere`);
  const target = bySource.get(file) ?? bySource.get(posix.join(file, 'README.md'));
  return target ? link(target) : `${REPO}/blob/main/${file}${hash ? `#${hash}` : ''}`;
}

/** A table as logos to choose from. Without JavaScript, everything is shown one below the other. */
const chooser = (id, label, choices) => `<div class="chooser" data-tabs>
<div class="tablist" role="tablist" aria-label="${label}">
${choices.map(({ name }, i) => `<button type="button" role="tab" id="${id}-tab-${i}" aria-controls="${id}-choice-${i}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${pictureOf(name, 30)}${name}</button>`).join('\n')}
</div>
${choices
  .map(
    (
      { name, href, facts },
      i,
    ) => `<div role="tabpanel" id="${id}-choice-${i}" aria-labelledby="${id}-tab-${i}"${i ? ' data-later' : ''}>
<p class="name">${pictureOf(name, 22)}${name}</p>
${facts.map(({ label: fact, html }) => `<div><b>${fact}</b>${html}</div>`).join('\n')}
${href ? `<a class="more" href="${href}">Show me how ${icon('arrow', 16)}</a>` : ''}
</div>`,
  )
  .join('\n')}
</div>
`;

function render(page) {
  const headings = [];
  /** The rows of a table to choose from, which the front page shows too. */
  const choices = [];
  /** What a comment asks for the table below it: to choose from its rows, or only to show logos. */
  let wanted;
  const taken = new Map();
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const text = html.replace(/<[^>]+>/g, '');
        const base = slugOf(text);
        const count = taken.get(base) ?? 0;
        taken.set(base, count + 1);
        const id = count ? `${base}-${count}` : base;
        headings.push({ id, html: text, depth });
        const picture = logoOf(text.replace(/^(With|On) /, ''), 24) ?? '';
        return `<h${depth} id="${id}">${picture}${html}<a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${depth}>\n`;
      },
      link({ href, tokens }) {
        const target = resolveLink(href, page);
        const outside = /^https?:/.test(target) && !target.startsWith(SITE);
        const inner = this.parser.parseInline(tokens);
        return `<a href="${escapeHtml(target)}"${outside ? ' class="outside"' : ''}>${inner}</a>`;
      },
      code: ({ text, lang }) => codeBlock(text, lang),
      html({ text }) {
        wanted = /^<!-- (choose|logos) -->/.exec(text)?.[1];
        return wanted ? '' : false;
      },
      table({ header, rows }) {
        const kind = wanted;
        wanted = undefined;
        if (!kind) return false;
        const name = ({ tokens }) => this.parser.parseInline(tokens).replace(/<[^>]+>/g, '');
        for (const [first] of rows) {
          if (!pictureOf(name(first))) {
            problems.push(`${page.source}: "${name(first)}" needs a logo in site/logos.mjs`);
          }
        }
        if (problems.length > 0) return '';
        if (kind === 'logos') {
          for (const [first] of rows) {
            const text = pictureOf(name(first), 20);
            first.tokens = [{ type: 'html', raw: text, text, block: false }, ...first.tokens];
          }
          return false;
        }
        const labels = header.slice(1).map(name);
        for (const [first, ...cells] of rows) {
          choices.push({
            name: name(first),
            href: /href="([^"]+)"/.exec(this.parser.parseInline(first.tokens))?.[1],
            facts: cells.map(({ tokens }, i) => ({
              label: labels[i],
              html:
                tokens.length === 1 && tokens[0].type === 'codespan'
                  ? codeBlock(tokens[0].text, 'sh')
                  : `<p>${this.parser.parseInline(tokens)}</p>`,
            })),
          });
        }
        return chooser(page.slug, name(header[0]), choices);
      },
      blockquote({ tokens }) {
        const html = this.parser.parse(tokens);
        const kind = /^<p>\[!(NOTE|IMPORTANT|WARNING)\]\s*/.exec(html);
        const title = { NOTE: 'Note', IMPORTANT: 'Important', WARNING: 'Careful' }[kind?.[1]];
        return kind
          ? `<aside class="note ${kind[1].toLowerCase()}"><b>${title}</b>${html.replace(kind[0], '<p>')}</aside>\n`
          : `<aside class="note">${html}</aside>\n`;
      },
    },
  });
  const html = marked
    .parse(withoutBanner(read(page.source)))
    .replace(/<table>/g, '<div class="table"><table>')
    .replace(/<\/table>/g, '</table></div>');
  return { html, headings, choices };
}

/** The text of each section, for the search box. */
function searchEntries(page, { html }) {
  const parts = html.split(/(?=<h[23] id=")/);
  return parts.map((part) => {
    const heading = /^<h[23] id="([^"]+)">(.*?)<a class="anchor"/.exec(part);
    const text = part
      .replace(/^<h[23][\s\S]*?<\/h[23]>/, '')
      .replace(/<button[\s\S]*?<\/button>/g, '')
      // Words around formatting belong together; blocks do not.
      .replace(/<\/?(?:a|b|code|em|span|strong)\b[^>]*>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      page: page.title,
      url: `${page.slug}/${heading ? `#${heading[1]}` : ''}`,
      title: heading ? heading[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&') : page.title,
      text: heading ? text : `${page.about} ${text}`,
    };
  });
}

rmSync(join(OUT, 'guide'), { recursive: true, force: true });
const rendered = new Map(PAGES.map((page) => [page.slug, render(page)]));
for (const { from, slug, hash } of checks) {
  const target = rendered.get(slug);
  if (hash && !target.headings.some(({ id }) => id === hash)) {
    problems.push(`${from}: there is no heading "${hash}" on the page "${slug}"`);
  }
}
if (problems.length > 0) {
  console.error(`The guides need a fix:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}

PAGES.forEach((page, i) => {
  const { html, headings } = rendered.get(page.slug);
  const text = layout({
    page,
    headings: headings.filter(({ depth }) => depth === 2 || depth === 3),
    body: html,
    previous: PAGES[i - 1],
    next: PAGES[i + 1],
    root: '../../',
    site: SITE,
    repo: REPO,
  });
  write(`guide/${page.slug}/index.html`, text);
});
const choicesOf = (slug) => rendered.get(slug).choices.map((choice) => ({ ...choice, slug }));
const front = { root: './', site: SITE, repo: REPO };
write(
  'index.html',
  layout({
    ...front,
    body: frontPage({
      codeBlock,
      places: ['server', 'serverless'].flatMap(choicesOf),
      databases: choicesOf('databases'),
      ...front,
    }),
  }),
);
write('404.html', layout({ ...front, root: '/bugtrail/', isMissing: true }));
/** An index of the guides in plain text, for coding agents: https://llmstxt.org */
const agentGuides = `## For coding agents

- [Set up Bugtrail](${SITE}agents/setup.md): Steps to follow when asked to add Bugtrail to a project
- [Fix an error](${SITE}agents/fix.md): Steps to follow when asked to fix what Bugtrail found`;
const guideLists = SECTIONS.map(({ title, pages }) => {
  const list = pages.map((page) => `- [${page.title}](${markdownUrl(page, SITE)}): ${page.about}`);
  return `## ${title}\n\n${list.join('\n')}`;
});
write(
  'llms.txt',
  `${[
    '# Bugtrail',
    '> Open-source error tracking that runs on your own Cloudflare account or your own server. Web, React, Node.js, Cloudflare Workers and Android apps send their errors to it, and it groups them into issues.',
    agentGuides,
    ...guideLists,
  ].join('\n\n')}\n`,
);
write(
  'guide/assets/search.json',
  `${JSON.stringify(PAGES.flatMap((page) => searchEntries(page, rendered.get(page.slug))))}\n`,
);
for (const file of ['style.css', 'script.js']) write(`guide/assets/${file}`, read(`site/${file}`));
for (const font of ['Geist-Variable.woff2', 'GeistMono-Variable.woff2']) {
  cpSync(join(ROOT, 'packages/ui/src/fonts', font), join(OUT, 'guide/assets', font));
}
cpSync(join(ROOT, 'packages/ui/public/favicon.svg'), join(OUT, 'guide/assets/logo.svg'));
const licences = read('packages/ui/public/third-party-licenses.txt');
write(
  'guide/assets/fonts-licence.txt',
  `Geist and Geist Mono\n\n${licences
    .slice(licences.indexOf('Copyright 2026 The Geist'))
    .split(/\n={10,}/)[0]
    .trim()}\n`,
);
console.log(`Wrote the front page and ${PAGES.length} guides to docs/.`);
