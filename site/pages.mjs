/** The pages of the documentation site, in the order of its menu. Each one is made from a Markdown file. */
export const SECTIONS = [
  {
    title: 'Get started',
    pages: [
      {
        slug: 'start',
        title: 'Get started',
        source: 'docs/start.md',
        about: 'From nothing to your first error, on Cloudflare or your own server.',
        icon: 'rocket',
      },
      {
        slug: 'coding-agents',
        title: 'Coding agents',
        source: 'docs/coding-agents.md',
        about: 'Set up from one prompt, and let an agent read and fix your errors.',
        icon: 'bot',
      },
      {
        slug: 'server',
        title: 'Your own server',
        source: 'docs/server.md',
        about: 'With Docker, Kubernetes or Node.js, without Cloudflare.',
        icon: 'server',
      },
      {
        slug: 'serverless',
        title: 'AWS, Google and Azure',
        source: 'docs/serverless.md',
        about: 'As a function on the cloud that you use already.',
        icon: 'zap',
      },
    ],
  },
  {
    title: 'Connect your app',
    pages: [
      {
        slug: 'web',
        title: 'Web',
        source: 'packages/sdk-web/README.md',
        about: 'See what breaks in your users’ browsers.',
        icon: 'globe',
        npm: 'bugtrail-sdk-web',
      },
      {
        slug: 'react',
        title: 'React',
        source: 'packages/sdk-react/README.md',
        about: 'Catch errors from rendering, with the components they came from.',
        icon: 'atom',
        npm: 'bugtrail-sdk-react',
      },
      {
        slug: 'node',
        title: 'Node.js',
        source: 'packages/sdk-node/README.md',
        about: 'Uncaught exceptions, rejections and Express errors from your servers.',
        icon: 'server',
        npm: 'bugtrail-sdk-node',
      },
      {
        slug: 'workers',
        title: 'Cloudflare Workers',
        source: 'packages/sdk-workers/README.md',
        about: 'Report what your handlers throw, without slowing the response.',
        icon: 'zap',
        npm: 'bugtrail-sdk-workers',
      },
      {
        slug: 'android',
        title: 'Android',
        source: 'jvm/bugtrail-android/README.md',
        about: 'Crashes are kept on the device and sent at the next start.',
        icon: 'phone',
      },
      {
        slug: 'spring-boot',
        title: 'Spring Boot',
        source: 'jvm/bugtrail-spring-boot-starter/README.md',
        about: 'Requests, scheduled tasks and threads, without writing code.',
        icon: 'server',
      },
      {
        slug: 'opentelemetry',
        title: 'Go, Rust and more',
        source: 'docs/opentelemetry.md',
        about: 'Every language that OpenTelemetry knows, without a package of ours.',
        icon: 'layers',
      },
    ],
  },
  {
    title: 'Use Bugtrail',
    pages: [
      {
        slug: 'alerts',
        title: 'Alerts',
        source: 'docs/alerts.md',
        about: 'Hear about new errors in chat, on your phone or by email.',
        icon: 'bell',
      },
      {
        slug: 'source-maps',
        title: 'Readable stack traces',
        source: 'docs/source-maps.md',
        about: 'See your own files and lines instead of minified ones.',
        icon: 'code',
      },
      {
        slug: 'privacy',
        title: 'Privacy',
        source: 'docs/privacy.md',
        about: 'What is stored about people, and how to keep less of it.',
        icon: 'shield',
      },
      {
        slug: 'databases',
        title: 'Choose a database',
        source: 'docs/databases.md',
        about: 'D1, Postgres, MySQL or Turso, and how to set each one up.',
        icon: 'server',
      },
      {
        slug: 'capacity',
        title: 'Database size',
        source: 'docs/capacity.md',
        about: 'How much room your errors need, in each kind of database.',
        icon: 'database',
      },
    ],
  },
  {
    title: 'Reference',
    pages: [
      {
        slug: 'command-line',
        title: 'Command line',
        source: 'packages/cli/README.md',
        about: 'Deploy Bugtrail and manage projects, keys and people.',
        icon: 'terminal',
        npm: 'bugtrail-cli',
      },
      {
        slug: 'reference',
        title: 'API and settings',
        source: 'packages/core/README.md',
        about: 'Every endpoint, limit and setting, and how grouping works.',
        icon: 'book',
        npm: 'bugtrail-core',
      },
    ],
  },
];

export const PAGES = SECTIONS.flatMap((section) =>
  section.pages.map((page) => ({ ...page, section: section.title })),
);

/** The outline icons of the site, drawn on a grid of 24. */
export const ICONS = {
  rocket: 'M5 15c-1.5 1.3-2 5-2 5s3.7-.5 5-2M9 14l-3-3c1-4 4.5-8 14-8 0 9.5-4 13-8 14zM15 9h.01',
  bot: 'M12 4v4M5 8h14v11H5zM2 13v2M22 13v2M9.5 12.5v2M14.5 12.5v2',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  atom: 'M12 12h.01M12 8c5.5 0 10 1.8 10 4s-4.5 4-10 4S2 14.2 2 12s4.5-4 10-4zM8.5 14C5.8 9.2 5.1 4.4 7 3.300S12.8 5.2 15.5 10s3.4 9.6 1.5 10.700S11.2 18.8 8.5 14z',
  server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
  zap: 'M13 3 4 14h7l-1 7 9-11h-7z',
  phone: 'M7 2h10v20H7zM11 18h2',
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20h4',
  code: 'm8 7-5 5 5 5M16 7l5 5-5 5',
  shield: 'M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6zM9 12l2 2 4-4',
  database:
    'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  terminal: 'm5 8 4 4-4 4M12 16h7',
  book: 'M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h12M9 8h6',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6 6 18',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  check: 'm5 12 5 5 9-10',
  theme: 'M12 3a9 9 0 1 0 0 18zM12 3a9 9 0 0 1 0 18',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  layers: 'm12 3 9 5-9 5-9-5zM3 13l9 5 9-5',
  users:
    'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 11a3.5 3.5 0 1 0-1-6.800M22 21c0-3-1.5-5-4-5.7',
  repeat: 'M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5',
};

/** Where the Markdown of a page is: next to the site for a guide, on GitHub for a package's README. */
export const markdownUrl = ({ source }, root) =>
  source.startsWith('docs/')
    ? `${root}${source.slice('docs/'.length)}`
    : `https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/${source}`;
