import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CliError } from './error.js';

export interface WranglerResult {
  code: number;
  stdout: string;
}

/** Runs the project's own wrangler, which uses the Cloudflare login of whoever runs it. */
export interface Wrangler {
  /** Keeps the output for the caller to read. `input` is typed in, so it shows in no process list. */
  capture(args: string[], input?: string): Promise<WranglerResult>;
  /**
   * Deploys, showing wrangler's output, and returns the Worker's address if it has one. The secrets
   * are set together with the new code, which may need them from its first request on.
   */
  deploy(secrets?: Record<string, string>): Promise<string | undefined>;
}

export function projectWrangler(cwd: string): Wrangler {
  function start(
    args: string[],
    options: { show: boolean; env?: Record<string, string>; input?: string | undefined },
  ) {
    let manifest: string;
    try {
      manifest = createRequire(join(cwd, 'package.json')).resolve('wrangler/package.json');
    } catch {
      throw new CliError(
        "wrangler is not installed here. Run your package manager's install first.",
      );
    }
    const bin = join(dirname(manifest), 'bin', 'wrangler.js');
    return new Promise<WranglerResult>((resolve, reject) => {
      // Node runs the file directly, so no shell can misread an argument.
      const child = spawn(process.execPath, [bin, ...args], {
        cwd,
        env: { ...process.env, ...options.env },
        stdio: [
          options.input === undefined ? 'inherit' : 'pipe',
          options.show ? 'inherit' : 'pipe',
          options.show ? 'inherit' : 'pipe',
        ],
      });
      child.stdin?.end(options.input);
      let stdout = '';
      let stderr = '';
      child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => {
        // What went wrong is in the one, and what it was doing in the other.
        const failed = code !== 0 && stdout && stderr;
        resolve({ code: code ?? 1, stdout: failed ? `${stdout}\n${stderr}` : stdout || stderr });
      });
    });
  }

  return {
    capture: (args, input) => start(args, { show: false, input }),
    async deploy(secrets = {}) {
      const folder = mkdtempSync(join(tmpdir(), 'bugtrail-'));
      const output = join(folder, 'output.ndjson');
      try {
        const env = { WRANGLER_OUTPUT_FILE_PATH: output };
        const file = join(folder, 'secrets.json');
        const args = ['deploy'];
        if (Object.keys(secrets).length > 0) {
          writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
          args.push('--secrets-file', file);
        }
        const { code } = await start(args, { show: true, env });
        if (code !== 0) throw new CliError('wrangler deploy failed; see its message above.');
        return deployedUrl(readFileSync(output, 'utf8'));
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
  };
}

/** Finds the address in the file wrangler writes: one JSON object on each line. */
export function deployedUrl(output: string): string | undefined {
  for (const line of output.split('\n').filter(Boolean)) {
    const entry = JSON.parse(line) as { type?: string; targets?: string[] };
    if (entry.type !== 'deploy') continue;
    return entry.targets?.find((target) => /^https:\/\/[^*\s]+$/.test(target))?.replace(/\/+$/, '');
  }
  return undefined;
}
