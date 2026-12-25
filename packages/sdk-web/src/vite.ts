import { SourceMap, type SourceMapPayload } from 'node:module';

interface Frame {
  function?: string;
  file?: string;
  line?: number;
  column?: number;
}

type DevRequest = AsyncIterable<unknown> & { headers: { host?: string | undefined } };

interface DevResponse {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body?: string): unknown;
}

interface ModuleGraph {
  getModuleByUrl(url: string): Promise<{ transformResult: { map: unknown } | null } | undefined>;
}

/** The parts of Vite's development server that are used, so that this package does not need Vite. */
interface DevServer {
  config: { base: string };
  middlewares: {
    use(path: string, handler: (request: DevRequest, response: DevResponse) => void): unknown;
  };
  environments?: { client?: { moduleGraph: ModuleGraph } };
  moduleGraph: ModuleGraph;
}

const PATH = '__bugtrail/frames';
const MAX_BODY = 200_000;

/**
 * A plugin for Vite that lets errors show the lines of your own files during development. Browsers
 * report the lines of what Vite made of them. It does nothing in a production build.
 */
export function bugtrail() {
  let base = '/';
  return {
    name: 'bugtrail',
    apply: 'serve' as const,
    configureServer(server: DevServer) {
      base = server.config.base;
      const graph = server.environments?.client?.moduleGraph ?? server.moduleGraph;
      server.middlewares.use(`${base}${PATH}`, (request, response) => {
        void answer(request, response, graph, base);
      });
    },
    transformIndexHtml() {
      return [
        {
          tag: 'script',
          // The SDK looks for this function.
          children: `globalThis.__BUGTRAIL_DEV__ = (frames) =>
  fetch(${JSON.stringify(`${base}${PATH}`)}, { method: 'POST', body: JSON.stringify(frames) }).then((r) => r.json());`,
          injectTo: 'head-prepend' as const,
        },
      ];
    },
  };
}

async function answer(
  request: DevRequest,
  response: DevResponse,
  graph: ModuleGraph,
  base: string,
): Promise<void> {
  try {
    let body = '';
    for await (const chunk of request) {
      body += chunk;
      if (body.length > MAX_BODY) throw new Error('Too many frames');
    }
    const frames = JSON.parse(body) as Frame[];
    const origin = `http://${request.headers.host}`;
    const mapped = await Promise.all(frames.map((frame) => mapFrame(frame, graph, origin, base)));
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(mapped));
  } catch {
    response.statusCode = 400;
    response.end();
  }
}

async function mapFrame(
  frame: Frame,
  graph: ModuleGraph,
  origin: string,
  base: string,
): Promise<Frame> {
  const { column, file, line } = frame;
  if (!file || !line || !column || !URL.canParse(file)) return frame;
  const { host, pathname, search } = new URL(file);
  if (host !== new URL(origin).host || !pathname.startsWith(base)) return frame;
  const url = `/${pathname.slice(base.length)}${search.replace(/([?&])t=\d+&?/, '$1').replace(/[?&]$/, '')}`;
  const map = (await graph.getModuleByUrl(url))?.transformResult?.map as
    | (SourceMapPayload & { mappings: string })
    | null
    | undefined;
  if (!map?.mappings) return frame;
  const entry = new SourceMap(map).findEntry(line - 1, column - 1);
  if (!('originalLine' in entry)) return frame;
  return { ...frame, line: entry.originalLine + 1, column: entry.originalColumn + 1 };
}
