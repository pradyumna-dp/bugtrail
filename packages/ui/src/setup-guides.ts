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
}

export const PLATFORM_IDS = ['web', 'react', 'node', 'workers', 'android'] as const;
export type SetupPlatform = (typeof PLATFORM_IDS)[number];

const options = (url: string, key: string) => `{
  url: '${url}',
  key: '${key}',
  release: '1.0.0',
  environment: 'production',
}`;
const THROW_LATER = "setTimeout(() => {\n  throw new Error('Hello from Bugtrail');\n}, 0);";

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
  },
  android: {
    label: 'Android',
    isWebPage: false,
    installLabel: 'In your app’s build.gradle.kts',
    install: 'implementation("io.github.pradyumna-dp:bugtrail-android:0.1.0")',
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
  },
};
