import { LOGOS } from './logos.mjs';
import { ICONS, markdownUrl, SECTIONS } from './pages.mjs';

/** A logo in its own colours, or in the colour of the text around it. */
export const logo = (key, size = 20, isPlain = false) => {
  const { light, dark, path } = LOGOS[key];
  const colours = isPlain ? ' plain' : `" style="--light:${light};--dark:${dark}`;
  return `<svg class="logo${colours}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
};

const keysByName = new Map(
  Object.entries(LOGOS).flatMap(([key, { names }]) => names.map((name) => [name, key])),
);
/** What the guides name that has no logo of its own. */
const DRAWN = { 'Your app': 'code', Email: 'mail', Webhook: 'zap' };

/** The logo of what the guides call by this name, or nothing. */
export const logoOf = (name, size) =>
  keysByName.has(name) ? logo(keysByName.get(name), size) : undefined;
export const pictureOf = (name, size) =>
  logoOf(name, size) ?? (DRAWN[name] ? icon(DRAWN[name], size) : undefined);

/** One of the site's own icons, or a logo by its key. */
export const icon = (name, size = 18) =>
  LOGOS[name]
    ? logo(name, size, true)
    : `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

const TITLE = 'Bugtrail';
const ABOUT =
  'Open-source error tracking that runs in your own cloud, without a server to look after.';

/** Set before the page is drawn, so that it does not flash in the other colours. */
const THEME = `document.documentElement.dataset.theme=(()=>{try{return localStorage.getItem('theme')}catch{}})()||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.classList.add('js')`;

function menu(current, root) {
  const item = ({ slug, title, icon: name }) =>
    `<li><a href="${root}guide/${slug}/"${slug === current ? ' aria-current="page"' : ''}>${icon(name, 17)}${title}</a></li>`;
  return `<nav class="menu" id="menu" aria-label="Guides">
<ul><li><a href="${root}"${current ? '' : ' aria-current="page"'}>${icon('layers', 17)}Overview</a></li></ul>
${SECTIONS.map(({ title, pages }) => `<h2>${title}</h2>\n<ul>\n${pages.map(item).join('\n')}\n</ul>`).join('\n')}
</nav>`;
}

const contents = (headings) =>
  `<ul>${headings.map(({ id, html, depth }) => `<li class="d${depth}"><a href="#${id}">${html}</a></li>`).join('')}</ul>`;

function guide({ page, headings, body, previous, next, root }) {
  const step = (target, label) =>
    target
      ? `<a href="../${target.slug}/"><span>${label}</span><b>${target.title}</b></a>`
      : '<i></i>';
  return `<main id="content" class="guide">
<article>
<nav class="crumbs" aria-label="Where you are"><a href="${root}">Bugtrail</a><span>/</span><span>${page.section}</span></nav>
<h1>${page.title}</h1>
<p class="lead">${page.about}</p>
<div class="meta">
${page.npm ? `<a href="https://www.npmjs.com/package/${page.npm}">${page.npm} on npm</a>\n` : ''}<a href="${markdownUrl(page, root)}">View as Markdown</a>
</div>
${headings.length > 1 ? `<details class="contents"><summary>On this page</summary>${contents(headings)}</details>` : ''}
<div class="text">
${body}</div>
<nav class="steps" aria-label="More guides">${step(previous, 'Previous')}${step(next, 'Next')}</nav>
</article>
${headings.length > 1 ? `<aside class="toc" aria-label="On this page"><b>On this page</b>${contents(headings)}</aside>` : ''}
</main>`;
}

const missing = (root) => `<main id="content" class="missing">
<p class="lead">404</p>
<h1>The trail ends here</h1>
<p>This page does not exist, or it has moved.</p>
<p><a class="button primary" href="${root}">Go to the front page</a></p>
</main>`;

export function layout(options) {
  const { page, body, root, site, repo, isMissing } = options;
  const title = isMissing
    ? `Not found · ${TITLE}`
    : page
      ? `${page.title} · ${TITLE}`
      : `${TITLE}: error tracking in your own cloud`;
  const about = page?.about ?? ABOUT;
  const address = page ? `${site}guide/${page.slug}/` : site;
  return `<!doctype html>
<html lang="en" data-root="${root}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${about}">
${isMissing ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${address}">`}
<meta property="og:title" content="${title}">
<meta property="og:description" content="${about}">
<meta property="og:type" content="website">
<meta property="og:url" content="${address}">
<meta property="og:image" content="${site}images/issues-light.png">
<link rel="icon" href="${root}guide/assets/logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="${root}guide/assets/style.css">
<script>${THEME}</script>
<script src="${root}guide/assets/script.js" defer></script>
</head>
<body>
<a class="skip" href="#content">Skip to the text</a>
<header class="top">
<button type="button" class="tool open-menu" data-menu aria-label="Menu" aria-controls="menu" aria-expanded="false">${icon('menu', 20)}</button>
<a class="brand" href="${root}"><img src="${root}guide/assets/logo.svg" width="28" height="28" alt="">Bugtrail<span>Docs</span></a>
<nav class="links" aria-label="Main">
<a href="${root}guide/start/">Get started</a>
<a href="${root}guide/reference/">Reference</a>
<a href="${repo}/releases">Releases</a>
</nav>
<button type="button" class="find" data-search>${icon('search', 17)}<span>Search</span><kbd>Ctrl</kbd><kbd>K</kbd></button>
<button type="button" class="tool" data-theme-switch aria-label="Switch between light and dark">${icon('theme', 19)}</button>
<a class="button small" href="${repo}">GitHub</a>
</header>
<div class="frame">
${menu(isMissing ? 'none' : page?.slug, root)}
<div class="page">
${isMissing ? missing(root) : page ? guide(options) : body}
<footer>
<p>Bugtrail is open source under the <a href="${repo}/blob/main/LICENSE">Apache 2.0 licence</a>. It is an independent project, and not part of Cloudflare or any other company named here. Their names and logos belong to them.</p>
<p><a href="${repo}">Source code</a><a href="${repo}/issues">Report a problem</a><a href="${repo}/blob/main/SECURITY.md">Security</a><a href="${root}guide/privacy/">Privacy</a></p>
</footer>
</div>
</div>
<dialog class="search" aria-label="Search the guides">
<form method="dialog"><label>${icon('search', 18)}<input type="search" placeholder="Search the guides" autocomplete="off" spellcheck="false" aria-label="Search the guides"></label><button aria-label="Close">Esc</button></form>
<div class="results" aria-live="polite"></div>
</dialog>
</body>
</html>
`;
}
