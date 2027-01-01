interface SetupGuide {
  label: string;
  /** Only pages send an origin, which a key can be limited to. */
  isWebPage: boolean;
  installLabel: string;
  install: string;
  codeLabel: string;
  code: (url: string, key: string) => string;
  testLabel: string;
  test: string;
  /** Optional steps that make stack traces show the source. Null where it needs none. */
  readable: ReadableGuide | null;
}

interface ReadableGuide {
  steps: { label: string; code: string }[];
}

export const PLATFORM_IDS = ['web', 'react', 'node', 'workers', 'android', 'go', 'rust'] as const;
export type SetupPlatform = (typeof PLATFORM_IDS)[number];

const options = (url: string, key: string) => `{
  url: '${url}',
  key: '${key}',
  release: '1.0.0',
  environment: 'production',
}`;
const THROW_LATER = "setTimeout(() => {\n  throw new Error('Hello from Bugtrail');\n}, 0);";

const vite = (sdk: string): ReadableGuide => ({
  steps: [
    {
      label: 'In vite.config.ts. The plugin is for development, the source map for your builds.',
      code: `import { bugtrail } from '${sdk}/vite';

export default defineConfig({
  plugins: [bugtrail()], // next to the plugins you have
  build: { sourcemap: 'hidden' },
});`,
    },
  ],
});

/** What a person pastes into their coding agent. Only the public key goes into it. */
export const agentPrompt = (
  url: string,
  projectId: string,
  key: string,
  /** The Android apps the key is limited to. */
  apps: readonly string[] | null = null,
  /** The web addresses it is limited to. */
  origins: readonly string[] | null = null,
) =>
  `Set up Bugtrail error tracking in this project.
Read https://pradyumna-dp.github.io/bugtrail/agents/setup.md and follow it. Read the whole file: if you only get a
summary of it, download it first.
My Bugtrail is at ${url}
Project ID: ${projectId}
Public ingest key: ${key}${
    apps
      ? `
This key only works in the Android app ${apps.join(', ')}.`
      : ''
  }${
    origins
      ? `
This key only works in a browser, on ${origins.join(', ')}. A server, such as Node.js or a Worker,
needs its own ingest key with no web address.`
      : ''
  }
Detect which platforms this repository uses, show me your plan, and ask before
creating cloud resources or changing a database. Never print or commit secret keys.
Finish by sending a test error from each platform and confirming that it arrived.`;

export const SOURCE_MAP_GUIDE = 'https://pradyumna-dp.github.io/bugtrail/guide/source-maps/';

export const ALERTS_GUIDE = 'https://pradyumna-dp.github.io/bugtrail/guide/alerts/';
export const OPENTELEMETRY_GUIDE = 'https://pradyumna-dp.github.io/bugtrail/guide/opentelemetry/';
export const PRIVACY_GUIDE = 'https://pradyumna-dp.github.io/bugtrail/guide/privacy/';

/** What a program with OpenTelemetry reads from its environment. */
const variables = (signal: 'traces' | 'logs') => (url: string, key: string) =>
  `OTEL_EXPORTER_OTLP_${signal.toUpperCase()}_ENDPOINT=${url}/otlp/v1/${signal}
OTEL_EXPORTER_OTLP_HEADERS=x-bugtrail-key=${key}
OTEL_SERVICE_NAME=shop
OTEL_RESOURCE_ATTRIBUTES=service.version=1.0.0,deployment.environment.name=production`;

/** Run in the Bugtrail folder, because it uses that folder's database. */
export const uploadCommand = (projectId: string) =>
  `npx bugtrail sourcemaps upload ../your-app/dist --release 1.0.0 --project ${projectId} --remote`;

export const SETUP_GUIDES: Record<SetupPlatform, SetupGuide> = {
  web: {
    label: 'Web',
    isWebPage: true,
    installLabel: 'Install',
    install: 'npm install bugtrail-sdk-web',
    codeLabel: 'In your app’s first file',
    code: (url, key) => `import { init } from 'bugtrail-sdk-web';

init(${options(url, key)});`,
    testLabel: 'Below init, to send a test error once',
    test: THROW_LATER,
    readable: vite('bugtrail-sdk-web'),
  },
  react: {
    label: 'React',
    isWebPage: true,
    installLabel: 'Install',
    install: 'npm install bugtrail-sdk-react',
    codeLabel: 'Where you create the root, such as main.tsx',
    code: (url, key) => `import { BugtrailProvider, ErrorBoundary, init } from 'bugtrail-sdk-react';

const bugtrail = init(${options(url, key)});

createRoot(document.getElementById('root')!).render(
  <BugtrailProvider client={bugtrail}>
    <ErrorBoundary fallback={<p>Something went wrong.</p>}>
      <App />
    </ErrorBoundary>
  </BugtrailProvider>,
);`,
    testLabel: 'Below init, to send a test error once',
    test: THROW_LATER,
    readable: vite('bugtrail-sdk-react'),
  },
  node: {
    label: 'Node',
    isWebPage: false,
    installLabel: 'Install',
    install: 'npm install bugtrail-sdk-node',
    codeLabel: 'At the top of the file you start',
    code: (url, key) => `import { init } from 'bugtrail-sdk-node';

export const bugtrail = init(${options(url, key)});`,
    testLabel: 'Below init, to send a test error once',
    test: "bugtrail.captureException(new Error('Hello from Bugtrail'));",
    readable: null,
  },
  workers: {
    label: 'Workers',
    isWebPage: false,
    installLabel: 'Install',
    install: 'npm install bugtrail-sdk-workers',
    codeLabel: 'Around your Worker’s handlers',
    code: (url, key) => `import { withBugtrail } from 'bugtrail-sdk-workers';

export default withBugtrail(${options(url, key)}, {
  async fetch(request, env, ctx) {
    return new Response('Hello');
  },
});`,
    testLabel: 'Inside fetch, to send a test error',
    test: "throw new Error('Hello from Bugtrail');",
    readable: {
      steps: [
        {
          label: 'In your Worker’s folder, to get the built files with their source map',
          code: 'npx wrangler deploy --dry-run --outdir dist',
        },
      ],
    },
  },
  android: {
    label: 'Android',
    isWebPage: false,
    installLabel: 'In your app’s build.gradle.kts',
    install: 'implementation("io.github.pradyumna-dp:bugtrail-android:0.7.0")',
    codeLabel: 'In your Application class, in onCreate',
    code: (url, key) => `Bugtrail.init(
    this,
    BugtrailOptions(
        "${url}",
        "${key}",
    ).setEnvironment("production"),
)`,
    testLabel: 'Below init, to send a test error once',
    test: 'Bugtrail.captureException(Exception("Hello from Bugtrail"))',
    readable: null,
  },
  go: {
    label: 'Go',
    isWebPage: false,
    installLabel: 'Install OpenTelemetry',
    install:
      'go get go.opentelemetry.io/otel go.opentelemetry.io/otel/sdk go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp',
    codeLabel: `Environment variables of your program. The code is in ${OPENTELEMETRY_GUIDE}`,
    code: variables('traces'),
    testLabel: 'Inside a span, to send a test error',
    test: 'span.RecordError(errors.New("Hello from Bugtrail"), trace.WithStackTrace(true))',
    readable: null,
  },
  rust: {
    label: 'Rust',
    isWebPage: false,
    installLabel: 'Install OpenTelemetry',
    install:
      'cargo add tracing tracing-subscriber opentelemetry_sdk opentelemetry-appender-tracing && cargo add opentelemetry-otlp --features logs,reqwest-rustls',
    codeLabel: `Environment variables of your program. The code is in ${OPENTELEMETRY_GUIDE}`,
    code: variables('logs'),
    testLabel: 'After the setup, to send a test error',
    test: 'tracing::error!("Hello from Bugtrail");',
    readable: null,
  },
};
