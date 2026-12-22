import { type FormEvent, useState } from 'react';
import { type Key, type Project, post, serviceUrl } from '../api';
import {
  Avatar,
  Banner,
  Button,
  Card,
  CodeBlock,
  CopyField,
  EmptyState,
  Field,
  formatNumber,
  Icon,
  Input,
  PageHeader,
  UsageMeter,
  WaitingState,
} from '../components';
import { useAction, useGet } from '../hooks';
import { href, navigate } from '../router';
import { useSession } from '../session';

export function ProjectsPage() {
  const { me, projects, reloadProjects } = useSession();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const { busy, error, run } = useAction();

  function create(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const project = await post<{ id: string }>('projects', { name });
      reloadProjects();
      navigate(href(['p', project.id, 'setup']));
    });
  }

  return (
    <>
      <PageHeader title="Projects" note="One for each app you watch">
        {me.isOwner && !adding && (
          <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
            New project
          </Button>
        )}
      </PageHeader>
      {adding && (
        <Card title="New project">
          <form className="app-row" onSubmit={create}>
            <Field label="Name" help="One project for each app, with all its platforms.">
              <Input
                autoFocus
                required
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Button type="submit" variant="primary" busy={busy}>
              Create
            </Button>
            <Button onClick={() => setAdding(false)}>Cancel</Button>
          </form>
          {error && <Banner tone="danger" title={error} />}
        </Card>
      )}
      {projects.length === 0 && (
        <div className="bt-card">
          <EmptyState icon="layout-grid" title="No projects yet">
            {me.isOwner
              ? 'Create one for the first app you want to watch.'
              : 'Nobody has added you to a project yet. Ask an admin to do that.'}
          </EmptyState>
        </div>
      )}
      <div className="app-grid">
        {projects.map((project) => (
          <ProjectCard key={project.id} project={project} />
        ))}
      </div>
    </>
  );
}

function ProjectCard({ project }: { project: Project }) {
  return (
    <section className="bt-card app-project">
      <div>
        <Avatar name={project.name} size="lg" />
        <div>
          <a href={href(['p', project.id, 'issues'])}>{project.name}</a>
          <p>
            {project.activeIssues === 0
              ? 'No active issues'
              : project.activeIssues === 1
                ? '1 active issue'
                : `${formatNumber(project.activeIssues)} active issues`}
            {project.droppedToday > 0 &&
              ` · ${formatNumber(project.droppedToday)} events dropped today`}
          </p>
        </div>
        <Icon name="chevron-right" />
      </div>
      <UsageMeter label="Events today" used={project.eventsToday} limit={project.maxEventsPerDay} />
    </section>
  );
}

const CHECK_MS = 3000;

/** Connecting the first app: a key, the code to paste, and proof that it works. */
export function SetupPage({ project }: { project: Project }) {
  const [origin, setOrigin] = useState('');
  const [key, setKey] = useState<(Key & { key: string }) | null>(null);
  const { busy, error, run } = useAction();
  const { reloadProjects } = useSession();
  const issues = useGet<{ items: { id: string }[] }>(
    key ? `projects/${project.id}/issues?limit=1` : null,
    { everyMs: CHECK_MS },
  );
  const first = issues.data?.items[0];

  function create(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const allowedOrigins = origin
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((part) => part.replace(/\/+$/, ''));
      setKey(
        await post(`projects/${project.id}/keys`, { type: 'ingest', name: 'web', allowedOrigins }),
      );
    });
  }

  return (
    <div className="app-stack app-narrow">
      <PageHeader
        title={`Connect ${project.name}`}
        note="Two steps, and the first error shows up here."
      />
      {!key ? (
        <Card title="1. Create a key">
          <form className="app-stack" onSubmit={create}>
            <Field
              label="Your web app’s address"
              help="Only pages at this address can send with the key. Separate several with commas. Leave it empty for Android or a server."
            >
              <Input
                placeholder="https://shop.example.com"
                value={origin}
                onChange={(event) => setOrigin(event.target.value)}
              />
            </Field>
            {error && <Banner tone="danger" title={error} />}
            <div>
              <Button type="submit" variant="primary" busy={busy}>
                Create key
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <>
          <Card title="1. Add this to your web app">
            <div className="app-stack">
              <CopyField
                label="Ingest key. It is public, so it may ship in your app."
                value={key.key}
              />
              <CodeBlock label="Install" code="npm install bugtrail-sdk-web" />
              <CodeBlock label="In your app’s first file" code={snippet(key.key)} />
            </div>
          </Card>
          <Card title="2. Check that it works">
            <WaitingState
              received={first !== undefined}
              onOpen={() => {
                reloadProjects();
                navigate(href(['p', project.id, 'issues', first?.id ?? '']));
              }}
            />
          </Card>
        </>
      )}
    </div>
  );
}

export const snippet = (key: string) => `import { init } from 'bugtrail-sdk-web';

init({
  url: '${serviceUrl()}',
  key: '${key}',
  release: '1.0.0',
  environment: 'production',
});`;
