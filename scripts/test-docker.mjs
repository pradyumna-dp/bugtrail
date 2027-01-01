// Runs the Docker image the way a new user will: with the project that create-bugtrail makes, and with
// the files for Kubernetes. Needs Docker; for Kubernetes also kind and kubectl.
// Run "pnpm build" and "docker build -f docker/Dockerfile -t bugtrail:test ." first.
// Usage: node scripts/test-docker.mjs compose|kubernetes
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

/** Sends an error and reads it back. */
async function follow(url, { project, ingestKey, readKey }, count) {
  const sent = await fetch(`${url}/api/v1/events`, {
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
  assert.equal(sent.status, 202);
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
