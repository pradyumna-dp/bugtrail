import { icon, logo, pictureOf } from './layout.mjs';
import { LOGOS } from './logos.mjs';
import { SECTIONS } from './pages.mjs';

const START = 'npx create-bugtrail my-errors';

const PROMPT = `Set up Bugtrail error tracking in this project.
Read https://pradyumna-dp.github.io/bugtrail/agents/setup.md and follow it. Read the whole file: if you only get a
summary of it, download it first.
Detect which platforms this repository uses, show me your plan, and ask before
creating cloud resources or changing a database. Never print or commit secret keys.
Finish by sending a test error from each platform and confirming that it arrived.`;

const APPS = [
  {
    id: 'web',
    name: 'Web',
    title: 'One call in your first file',
    text: 'Uncaught errors and rejected promises are reported on their own.',
    lang: 'ts',
    code: `import { init } from 'bugtrail-sdk-web';

init({
  url: 'https://my-errors.example.workers.dev', // your Bugtrail
  key: 'bt_ingest_…',
  release: '1.0.0',
});`,
  },
  {
    id: 'react',
    name: 'React',
    title: 'A boundary that reports',
    text: 'Shows a fallback, and names the components that led to the error.',
    lang: 'tsx',
    code: `<BugtrailProvider client={bugtrail}>
  <ErrorBoundary fallback={<p>Please reload the page.</p>}>
    <App />
  </ErrorBoundary>
</BugtrailProvider>`,
  },
  {
    id: 'node',
    name: 'Node.js',
    title: 'One line for Express',
    text: 'Uncaught exceptions are reported before the process ends.',
    lang: 'ts',
    code: `const bugtrail = init({ url, key, release: '1.0.0' });

// After your routes
app.use(expressErrorHandler(bugtrail));`,
  },
  {
    id: 'workers',
    name: 'Workers',
    title: 'Wrap your handlers',
    text: 'Errors are sent after the response, so nothing gets slower.',
    lang: 'ts',
    code: `export default withBugtrail((env) => ({ url, key: env.BUGTRAIL_KEY }), {
  async fetch(request, env, ctx) {
    return checkout(request);
  },
});`,
  },
  {
    id: 'android',
    name: 'Android',
    title: 'Start it with your app',
    text: 'A crash is kept on the device and sent at the next start.',
    lang: 'kotlin',
    code: `class ShopApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Bugtrail.init(this, BugtrailOptions(url, key))
    }
}`,
  },
];

/** The icon that each app has in the menu. */
const icons = new Map(SECTIONS.flatMap(({ pages }) => pages.map(({ slug, icon }) => [slug, icon])));

const FEATURES = [
  [
    'layers',
    'Issues, not logs',
    'A thousand copies of an error become one issue, with its count, releases and users.',
  ],
  [
    'code',
    'Your own lines',
    'Source maps and R8 mappings turn minified stack traces back into your code.',
  ],
  [
    'repeat',
    'Knows what came back',
    'A resolved error that happens again in a newer release opens by itself.',
  ],
  ['bell', 'Tells you first', 'New errors reach Slack, Discord, Teams, your phone or your inbox.'],
  [
    'shield',
    'Private by default',
    'Emails, passwords, tokens and card-like numbers go before anything is stored.',
  ],
  ['users', 'Room for a team', 'Separate projects, with admins, members and viewers for each.'],
];

/** The path that a bug leaves behind: the one drawing of the page. */
const TRAIL = `<svg class="trail" viewBox="0 0 520 300" fill="none" aria-hidden="true">
<path class="steps-line" pathLength="100" d="M-10 262C70 262 74 172 146 172s70 72 142 72 66-164 152-164"/>
<g class="bug" transform="translate(440 80)"><circle r="46" class="halo"/><circle r="29" class="body"/><path d="M-13-13c7 0 8 13 13 13s6-13 13-13M-13 13C-6 13-5 0 0 0s6 13 13 13M-14 0h28"/><circle r="5" class="heart"/></g>
</svg>`;

/** An icon of the site, or a logo in its own colours. */
const picture = (name, size) => (LOGOS[name] ? logo(name, size) : icon(name, size));

export function frontPage({ codeBlock, places, databases, root, repo }) {
  const tile = ({ name, href, slug }) =>
    `<a href="${root}guide/${slug}/${href}">${pictureOf(name, 30)}${name}</a>`;
  const card = ({ slug, title, about, icon: name }) =>
    `<a class="card" href="${root}guide/${slug}/">${picture(name, 20)}<b>${title}</b><span>${about}</span></a>`;
  const screenshot = (name, alt) =>
    `<img class="on-light" src="${root}images/${name}-light.png" width="2560" height="1600" alt="${alt}" loading="lazy"><img class="on-dark" src="${root}images/${name}-dark.png" width="2560" height="1600" alt="${alt}" loading="lazy">`;
  return `<main id="content" class="front">
<section class="hero">
${TRAIL}
<h1>Find the bug.<br>Keep the data.</h1>
<p class="lead">Open-source error tracking that runs in your own cloud, without a server to look after.</p>
<div class="actions">
<a class="button primary" href="${root}guide/start/">Get started</a>
<button type="button" class="button command" data-copy-text="${START}">${icon('terminal')}<code>${START}</code></button>
<button type="button" class="button" data-copy-prompt>${icon('bot')}Copy prompt for your agent</button>
</div>
<p class="fine">Free and open source. Runs on Cloudflare, where the free plan is enough to begin with, or on <a href="./guide/server/">your own server</a>.</p>
</section>

<section>
<h2>Every app reports to one place</h2>
<div class="tabs" data-tabs>
<div class="tablist" role="tablist" aria-label="Your app">
${APPS.map(({ id, name }, i) => `<button type="button" role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${picture(icons.get(id), 18)}${name}</button>`).join('\n')}
</div>
${APPS.map(
  (
    { id, title, text, lang, code },
    i,
  ) => `<div role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}"${i ? ' data-later' : ''}>
<div class="panel-text"><h3>${title}</h3><p>${text}</p><a class="more" href="${root}guide/${id}/">Read the guide ${icon('arrow', 16)}</a></div>
${codeBlock(code, lang)}</div>`,
).join('\n')}
</div>
</section>

<section>
<h2>Put it where you like</h2>
<p class="lead">In your own cloud account or on your own server, with the database you already know.</p>
<h3 class="group">Runs on</h3>
<div class="tiles">
<a href="${root}guide/start/">${pictureOf('Cloudflare', 30)}Cloudflare</a>
${places.map(tile).join('\n')}
</div>
<h3 class="group">Keeps errors in</h3>
<div class="tiles">
${databases.map(tile).join('\n')}
</div>
</section>

<section>
<h2>One page for each cause</h2>
<p class="lead">Errors are grouped by what went wrong, so you work through issues and not through logs.</p>
<div class="shot">${screenshot('issues', 'The issues page of Bugtrail: a chart of errors over time above a list of grouped errors, each with its count and status')}</div>
<div class="features">
${FEATURES.map(([name, title, text]) => `<div>${icon(name, 20)}<h3>${title}</h3><p>${text}</p></div>`).join('\n')}
</div>
</section>

<section class="agent">
<div>
<h2>Let your coding agent do it</h2>
<p>Paste one prompt. It finds out which apps you have, shows you a plan, sets Bugtrail up and checks that errors arrive. Later it can read your errors and fix them.</p>
<div class="actions"><button type="button" class="button primary" data-copy-prompt>${icon('copy')}Copy prompt</button><a class="button" href="${root}guide/coding-agents/">What agents can do</a></div>
</div>
<pre id="prompt" tabindex="0">${PROMPT}</pre>
</section>

<section>
<h2>Guides</h2>
${SECTIONS.map(({ title, pages }) => `<h3 class="group">${title}</h3>\n<div class="cards">\n${pages.map(card).join('\n')}\n</div>`).join('\n')}
</section>

<section class="closing">
<h2>Yours, all of it</h2>
<p class="lead">Your errors stay in your own database. Nothing is sent to the makers of Bugtrail, and you can read every line of its code.</p>
<div class="actions"><a class="button primary" href="${root}guide/start/">Get started</a><a class="button" href="${repo}">See the code</a></div>
</section>
</main>`;
}
