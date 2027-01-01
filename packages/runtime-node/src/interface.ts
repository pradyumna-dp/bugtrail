import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** The files of the dashboard, held in memory. */
export interface Interface {
  /** Undefined when the path is not one of them, and Bugtrail itself should answer. */
  respond(method: string, pathname: string, headers: Headers): Response | undefined;
}

interface File {
  body: Uint8Array<ArrayBuffer>;
  gzip: Uint8Array<ArrayBuffer> | null;
  headers: Record<string, string>;
}

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

export interface InterfaceOptions {
  /** The folder of the built files. By default, those of the package `bugtrail-ui`. */
  folder?: string;
  /** The same as in the config of Bugtrail. */
  basePath?: string;
}

/** Reads the dashboard, so that one server answers for it too. Needs the package `bugtrail-ui`. */
export function loadInterface({ basePath = '', ...options }: InterfaceOptions = {}): Interface {
  const folder = options.folder ?? installed();
  const files = new Map<string, File>();
  const common = commonHeaders(folder);
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const type = TYPES[extname(entry.name)];
    if (!entry.isFile() || !type) continue;
    const path = join(entry.parentPath, entry.name);
    const name = path.slice(join(folder, '/').length).replaceAll('\\', '/');
    const body = new Uint8Array(readFileSync(path));
    const tag = createHash('sha256').update(body).digest('base64url').slice(0, 20);
    files.set(name, {
      body,
      // Fonts are packed already.
      gzip: type.startsWith('font/') ? null : new Uint8Array(gzipSync(body)),
      headers: {
        ...common,
        'content-type': type,
        etag: `"${tag}"`,
        vary: 'accept-encoding',
        // The names of these change with what is in them.
        'cache-control': name.startsWith('assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      },
    });
  }
  if (!files.has('index.html')) throw new Error(`There is no dashboard in ${folder}`);

  return {
    respond(method, pathname, headers) {
      if (method !== 'GET' && method !== 'HEAD') return undefined;
      // Without the slash at the end, the addresses in the page would lead somewhere else.
      if (basePath && pathname === basePath) {
        return new Response(null, { status: 308, headers: { location: `${basePath}/` } });
      }
      if (!pathname.startsWith(`${basePath}/`)) return undefined;
      const file = files.get(pathname.slice(basePath.length + 1) || 'index.html');
      if (!file) return undefined;
      if (headers.get('if-none-match') === file.headers.etag) {
        return new Response(null, { status: 304, headers: file.headers });
      }
      const gzip = /\bgzip\b/.test(headers.get('accept-encoding') ?? '') ? file.gzip : null;
      return new Response(method === 'HEAD' ? null : (gzip ?? file.body), {
        headers: { ...file.headers, ...(gzip && { 'content-encoding': 'gzip' }) },
      });
    },
  };
}

function installed(): string {
  for (const from of [join(process.cwd(), 'package.json'), fileURLToPath(import.meta.url)]) {
    try {
      return join(dirname(createRequire(from).resolve('bugtrail-ui/package.json')), 'dist');
    } catch {
      // Maybe next to this package.
    }
  }
  throw new Error('The dashboard is not installed. Run: npm install bugtrail-ui');
}

/** The dashboard says itself which headers it needs, in the form that Cloudflare reads. */
function commonHeaders(folder: string): Record<string, string> {
  const lines = readFileSync(join(folder, '_headers'), 'utf8').split(/\r?\n/);
  const pairs = lines.flatMap((line) => {
    const [, name, value] = /^\s+([\w-]+):\s*(.+)$/.exec(line) ?? [];
    return name && value ? [[name.toLowerCase(), value.trim()] as const] : [];
  });
  return Object.fromEntries(pairs);
}
