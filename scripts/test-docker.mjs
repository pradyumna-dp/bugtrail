// Runs the Docker image the way a new user will: with the project that create-bugtrail makes, and with
// the files for Kubernetes. Needs Docker; for Kubernetes also kind and kubectl.
// Run "pnpm build" and "docker build -f docker/Dockerfile -t bugtrail:test ." first.
// Usage: node scripts/test-docker.mjs compose|kubernetes
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const IMAGE = 'bugtrail:test';
const repository = fileURLToPath(new URL('..', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'bugtrail-docker-'));
const step = (text) => console.log(`== ${text}`);
// What a command says when it fails becomes part of the error.
const run = (command, args, { cwd = folder, input } = {}) =>
  execFileSync(command, args, { cwd, input, encoding: 'utf8', timeout: 240_000 });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what, check) {
  let last;
  for (let i = 0; i < 90; i++) {
    try {
      const result = await check();
      if (result) return result;
      last = result;
    } catch (error) {
      last = error;
    }
    await wait(1000);
  }
  throw new Error(`Waited in vain for ${what}: ${last}`);
}

/** The blocks of code under a heading of the guide, so that what people read is what is tested. */
const guide = readFileSync(join(repository, 'docs/server.md'), 'utf8').replaceAll('\r\n', '\n');
const blocks = (heading) =>
  [
    ...guide
      .split(`\n${heading}\n`)[1]
      .split(/\n##+ /)[0]
      .matchAll(/```\w+\n([\s\S]*?)```/g),
  ].map(([, code]) => code);

const send = (url, { ingestKey }) =>
  fetch(`${url}/api/v1/events`, {
    method: 'POST',
    headers: { 'x-bugtrail-key': ingestKey },
    body: JSON.stringify({
      events: [
        {
          eventId: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          platform: 'node',
          error: { type: 'Error', message: 'from the container' },
        },
      ],
    }),
  });

/** Sends an error and reads it back. */
async function follow(url, made, count) {
  const { project, readKey } = made;
  assert.equal((await send(url, made)).status, 202);
  await until(`${count} stored`, async () => {
    const response = await fetch(`${url}/api/v1/projects/${project.id}/issues`, {
      headers: { authorization: `Bearer ${readKey}` },
    });
    return (await response.json()).items?.[0]?.eventCount === count;
  });
  assert.match(await (await fetch(url)).text(), /<title>Bugtrail<\/title>/);
}

async function compose() {
  step('create a project');
  const create = join(repository, 'packages/create-bugtrail/dist/bin.js');
  run(process.execPath, [create, 'my-errors', '--on', 'docker']);
  const project = join(folder, 'my-errors');
  const path = join(project, 'compose.yaml');
  writeFileSync(path, readFileSync(path, 'utf8').replace(/image: ghcr\.io\S+/, `image: ${IMAGE}`));
  const docker = (...args) => run('docker', ['compose', ...args], { cwd: project });
  try {
    step('start it');
    docker('up', '-d', '--wait', '--wait-timeout', '120');
    const url = 'http://127.0.0.1:8080';
    await until('the server', async () => (await fetch(`${url}/healthz`)).ok);
    const bugtrail = (...args) => docker('exec', '-T', 'bugtrail', 'bugtrail', ...args);
    const made = JSON.parse(bugtrail('project', 'create', 'Shop', '--json'));
    assert.match(bugtrail('user', 'invite', 'me@example.com', '--owner'), /#\/invite\//);
    step('send an error and read it back');
    await follow(url, made, 1);
    step('start it again, and find the error still there');
    docker('down');
    docker('up', '-d', '--wait', '--wait-timeout', '120');
    await until('the server', async () => (await fetch(`${url}/healthz`)).ok);
    await follow(url, made, 2);
    step('open it to others on an IP address, with HTTPS');
    const ip = Object.values(networkInterfaces())
      .flat()
      .find(({ family, internal }) => family === 'IPv4' && !internal).address;
    const here = (text) => text.replaceAll('203.0.113.10', ip);
    const [caddy, override] = blocks('### Without a domain');
    // Let's Encrypt cannot reach this computer, so here Caddy signs the certificate itself.
    const own = here(caddy).replace(/issuer acme \{[^}]*\}/, 'issuer internal');
    assert.match(own, /issuer internal/);
    writeFileSync(join(project, 'Caddyfile'), own);
    writeFileSync(join(project, 'compose.override.yaml'), override);
    // Port 443 is taken on the computers of GitHub.
    writeFileSync(path, readFileSync(path, 'utf8').replace('"443:443"', '"18443:443"'));
    const settings = blocks('## With Docker')[1].replaceAll('errors.example.com', ip);
    appendFileSync(join(project, '.env'), `\n${settings}`);
    docker('up', '-d', '--wait', '--wait-timeout', '120');
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    await until('HTTPS', async () => (await fetch(`https://${ip}:18443/healthz`)).ok);
    await follow(`https://${ip}:18443`, made, 3);
    step('stop the database: errors are not accepted, so that the SDK sends them again');
    docker('stop', 'database');
    assert.equal((await send(url, made)).status, 503);
    assert.equal((await fetch(`${url}/healthz`)).status, 503);
    docker('start', 'database');
    await until('the database', async () => (await fetch(`${url}/healthz`)).ok);
    step('make a backup, and go back to it');
    const [backup, restore] = blocks('### Back up and upgrade');
    run('sh', ['-ec', backup], { cwd: project });
    await follow(url, made, 4);
    run('sh', ['-ec', restore], { cwd: project });
    await until('the server', async () => (await fetch(`${url}/healthz`)).ok);
    await follow(url, made, 4);
    step('stop it: it ends by itself, without being killed');
    docker('stop', 'bugtrail');
    const state = docker('ps', '-a', '--format', '{{.Service}} {{.ExitCode}}');
    assert.match(state, /^bugtrail 0$/m);
  } catch (error) {
    console.log(docker('logs', '--tail', '40'));
    throw error;
  } finally {
    docker('down', '-v');
  }
}

const POSTGRES = `
apiVersion: apps/v1
kind: Deployment
metadata: { name: postgres }
spec:
  selector: { matchLabels: { app: postgres } }
  template:
    metadata: { labels: { app: postgres } }
    spec:
      containers:
        - name: postgres
          image: postgres:18-alpine
          env: [{ name: POSTGRES_PASSWORD, value: test }]
          readinessProbe: { exec: { command: [pg_isready, -U, postgres, -h, 127.0.0.1] }, periodSeconds: 2 }
---
apiVersion: v1
kind: Service
metadata: { name: postgres }
spec: { selector: { app: postgres }, ports: [{ port: 5432 }] }
`;

async function kubernetes() {
  const kubectl = (...args) => run('kubectl', ['--context', 'kind-bugtrail', ...args]);
  step('create a cluster');
  run('kind', ['create', 'cluster', '--name', 'bugtrail', '--wait', '120s']);
  let forward;
  try {
    run('kind', ['load', 'docker-image', IMAGE, '--name', 'bugtrail']);
    run('kubectl', ['--context', 'kind-bugtrail', 'apply', '-f', '-'], { input: POSTGRES });
    kubectl('rollout', 'status', 'deployment/postgres', '--timeout=120s');
    const address = 'postgres://postgres:test@postgres:5432/postgres?sslmode=disable';
    kubectl(
      'create',
      'secret',
      'generic',
      'bugtrail',
      `--from-literal=BUGTRAIL_DATABASE_URL=${address}`,
    );

    step('apply the files of this repository');
    const files = kubectl('kustomize', join(repository, 'deploy/kubernetes'));
    const input = files.replace(/image: ghcr\.io\S+/g, `image: ${IMAGE}`);
    run('kubectl', ['--context', 'kind-bugtrail', 'apply', '-f', '-'], { input });
    for (const name of ['ingest', 'worker']) {
      kubectl('rollout', 'status', `deployment/bugtrail-${name}`, '--timeout=150s');
    }
    const made = JSON.parse(
      kubectl(
        'exec',
        'deploy/bugtrail-ingest',
        '-c',
        'bugtrail',
        '--',
        'bugtrail',
        'project',
        'create',
        'Shop',
        '--json',
      ),
    );
    forward = spawn(
      'kubectl',
      ['--context', 'kind-bugtrail', 'port-forward', 'service/bugtrail', '18080:80'],
      { stdio: 'ignore' },
    );
    const url = 'http://127.0.0.1:18080';
    await until('the service', async () => (await fetch(`${url}/healthz`)).ok);
    step('send an error and read it back');
    await follow(url, made, 1);
  } catch (error) {
    console.log(kubectl('get', 'pods', '-o', 'wide'));
    console.log(
      kubectl('logs', '-l', 'app.kubernetes.io/name=bugtrail', '--all-containers', '--tail=30'),
    );
    throw error;
  } finally {
    forward?.kill();
    run('kind', ['delete', 'cluster', '--name', 'bugtrail']);
  }
}

try {
  await { compose, kubernetes }[process.argv[2]]();
  step('done');
} catch (error) {
  console.error(error);
  // Shows on the page of the run, also for those who cannot read its log.
  const text = `${error?.stdout ?? ''}\n${error?.stack ?? error}`.slice(0, 3000);
  console.log(`::error::${text.replaceAll('\n', '%0A')}`);
  process.exitCode = 1;
}
