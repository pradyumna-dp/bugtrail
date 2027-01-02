import { type FormEvent, useState } from 'react';
import { canIngest, type Key, type Project, post, serviceUrl } from '../api';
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
  LoadingCard,
  PageHeader,
  SegmentedControl,
  Select,
  UsageMeter,
  WaitingState,
} from '../components';
import { useAction, useGet, useSaved } from '../hooks';
import { href, navigate } from '../router';
import { useSession } from '../session';
import {
  agentPrompt,
  PLATFORM_IDS,
  SETUP_GUIDES,
  type SetupPlatform,
  SOURCE_MAP_GUIDE,
  uploadCommand,
} from '../setup-guides';

export function ProjectsPage() {
  const { me, projects, databases, reloadProjects } = useSession();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [database, setDatabase] = useState('');
  const { busy, error, run } = useAction();

  function create(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const project = await post<{ id: string }>('projects', {
        name,
        ...(database && { database }),
      });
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
            {databases.length > 0 && (
              <Field label="Database" help="Holds its errors. This cannot be changed later.">
                <Select
                  value={database}
                  onChange={(event) => setDatabase(event.target.value)}
                  options={[
                    { value: '', label: 'Main database' },
                    ...databases.map((name) => ({ value: name, label: name })),
                  ]}
                />
              </Field>
            )}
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
        <Avatar name={project.name} id={project.id} size="lg" />
        <div>
          <a href={href(['p', project.id, 'issues'])}>{project.name}</a>
          <p>
            {project.isUnavailable
              ? `Its database “${project.database}” does not answer`
              : project.activeIssues === 0
                ? 'No active issues'
                : project.activeIssues === 1
                  ? '1 active issue'
                  : `${formatNumber(project.activeIssues)} active issues`}
          </p>
        </div>
        <Icon name="chevron-right" />
      </div>
      <div className="app-stack">
        <span className="bt-muted app-projectnote">
          {formatNumber(project.eventsToday)} events today
          {project.droppedToday > 0 && `, ${formatNumber(project.droppedToday)} more dropped`}
        </span>
        <UsageMeter
          label="Daily limit"
          // New events and repeats each have this limit. The fuller one is what matters.
          used={Math.max(project.eventsToday - project.repeatedToday, project.repeatedToday)}
          limit={project.maxEventsPerDay}
        />
      </div>
    </section>
  );
}

const CHECK_MS = 3000;

/** Connecting an app: a key, the code to paste, and proof that it works. */
export function SetupPage({ project }: { project: Project }) {
  const { reloadProjects } = useSession();
  const keys = useGet<{ items: Key[] }>(
    project.role === 'admin' ? `projects/${project.id}/keys` : null,
  );
  const [adding, setAdding] = useState(false);
  const [platform, setPlatform] = useSaved<SetupPlatform>('platform', PLATFORM_IDS, 'web');
  const [chosen, setChosen] = useState<string | null>(null);
  const issues = useGet<{ items: { id: string }[] }>(`projects/${project.id}/issues?limit=1`, {
    everyMs: CHECK_MS,
  });
  const first = issues.data?.items[0];

  const header = (
    <PageHeader
      title={`Connect ${project.name}`}
      note="Add Bugtrail to your app, then check that errors arrive."
    />
  );
  if (project.role !== 'admin') {
    return (
      <>
        {header}
        <div className="bt-card">
          <EmptyState icon="key" title="Only admins can connect an app" />
        </div>
      </>
    );
  }
  if (keys.error) return <Banner tone="danger" title={keys.error.message} />;
  if (!keys.data) {
    return (
      <div className="app-stack app-narrow">
        {header}
        <LoadingCard lines={8} />
      </div>
    );
  }

  const usable = keys.data.items.filter(canIngest);
  const guide = SETUP_GUIDES[platform];
  const worksHere = ({ allowedOrigins, allowedApps }: Key) =>
    (!allowedOrigins || guide.isWebPage) && (!allowedApps || platform === 'android');
  // The newest one that works for this platform, unless someone picks another.
  const key =
    usable.find(({ id }) => id === chosen) ?? usable.filter(worksHere).at(-1) ?? usable.at(-1);
  if (!key || adding) {
    return (
      <div className="app-stack app-narrow">
        {header}
        <NewKey
          project={project}
          onCreated={(created) => {
            keys.update(({ items }) => ({ items: [...items, created] }));
            setChosen(created.id);
            setAdding(false);
          }}
          onCancel={key && (() => setAdding(false))}
        />
      </div>
    );
  }

  // An agent sets up every platform it finds, so a key for one Android app is the last choice.
  const promptKey = key.allowedApps ? (usable.filter((k) => !k.allowedApps).at(-1) ?? key) : key;
  return (
    <div className="app-stack app-narrow">
      {header}
      <Card title="Let a coding agent do it">
        <div className="app-stack">
          <span className="bt-muted">
            Paste this into Claude Code, Codex or another agent, in your app's folder. Or follow the
            steps below yourself.
          </span>
          <CodeBlock
            label="Prompt"
            code={agentPrompt(
              serviceUrl(),
              project.id,
              promptKey.publicKey ?? 'YOUR_INGEST_KEY',
              promptKey.allowedApps,
              promptKey.allowedOrigins,
            )}
          />
        </div>
      </Card>
      <SegmentedControl
        label="Your app"
        value={platform}
        onChange={setPlatform}
        options={PLATFORM_IDS.map((id) => ({ value: id, label: SETUP_GUIDES[id].label }))}
      />
      <Card
        title="1. Add this to your app"
        action={
          <Button size="sm" icon="plus" onClick={() => setAdding(true)}>
            New key
          </Button>
        }
      >
        <div className="app-stack">
          {usable.length > 1 && (
            <Field label="Key">
              <Select
                value={key.id}
                onChange={(event) => setChosen(event.target.value)}
                options={usable.map(({ id, name, allowedOrigins, allowedApps }) => ({
                  value: id,
                  label: `${name}: ${
                    [...(allowedOrigins ?? []), ...(allowedApps ?? [])].join(', ') ||
                    'usable from anywhere'
                  }`,
                }))}
              />
            </Field>
          )}
          {key.publicKey ? (
            <CopyField
              label="Ingest key. It is public, so it may ship in your app."
              value={key.publicKey}
            />
          ) : (
            <Banner title={`The key “${key.name}” cannot be shown again`}>
              It was made by an older version of Bugtrail. It still works. If you do not have it any
              more, create a new key.
            </Banner>
          )}
          <CodeBlock label={guide.installLabel} code={guide.install} />
          <CodeBlock
            label={guide.codeLabel}
            code={guide.code(serviceUrl(), key.publicKey ?? 'YOUR_INGEST_KEY')}
          />
          {key.allowedOrigins &&
            (guide.isWebPage ? (
              <span className="bt-muted">
                This key only works on pages at {key.allowedOrigins.join(', ')}.
              </span>
            ) : (
              <Banner tone="warning" title={`This key does not work for ${guide.label}`}>
                It only works on pages at {key.allowedOrigins.join(', ')}. Create a new key and
                leave the address empty.
              </Banner>
            ))}
          {key.allowedApps &&
            (platform === 'android' ? (
              <span className="bt-muted">
                This key only works in the app {key.allowedApps.join(', ')}.
              </span>
            ) : (
              <Banner tone="warning" title={`This key does not work for ${guide.label}`}>
                It only works in the Android app {key.allowedApps.join(', ')}. Create a new key.
              </Banner>
            ))}
        </div>
      </Card>
      <Card title="2. Check that it works">
        {first ? (
          <WaitingState
            received
            title="Errors are arriving"
            action={
              <Button
                variant="primary"
                onClick={() => {
                  reloadProjects();
                  navigate(href(['p', project.id, 'issues', first.id]));
                }}
              >
                Open the latest issue
              </Button>
            }
          >
            {project.name} is connected to Bugtrail.
          </WaitingState>
        ) : (
          <div className="app-stack">
            <CodeBlock label={guide.testLabel} code={guide.test} />
            <WaitingState title="Waiting for your first error">
              Run your app. The error shows up here within a few seconds. Remove the test code
              afterwards.
            </WaitingState>
          </div>
        )}
      </Card>
      {guide.readable && (
        <Card title="3. Show your own files and lines (optional)">
          <div className="app-stack">
            <p>
              Errors arrive without this too. But browsers and Workers run a built version of your
              code, so their stack traces name built files. A source map lets Bugtrail show the
              lines you wrote.
            </p>
            {guide.readable.steps.map(({ label, code }) => (
              <CodeBlock key={label} label={label} code={code} />
            ))}
            <CodeBlock
              label="In your Bugtrail folder, after each build and before you publish it. The release must be the same as in init."
              code={uploadCommand(project.id)}
            />
            <a href={SOURCE_MAP_GUIDE} target="_blank" rel="noreferrer">
              Read the full guide
            </a>
          </div>
        </Card>
      )}
    </div>
  );
}

function NewKey(props: {
  project: Project;
  onCreated: (key: Key) => void;
  onCancel: (() => void) | undefined;
}) {
  const [origin, setOrigin] = useState('');
  const { busy, error, run } = useAction();

  function create(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const allowedOrigins = origin
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((part) => part.replace(/\/+$/, ''));
      const body = { type: 'ingest', name: 'web', allowedOrigins };
      props.onCreated(await post<Key>(`projects/${props.project.id}/keys`, body));
    });
  }
  return (
    <Card title={props.onCancel ? 'New key' : '1. Create a key'}>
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
        <div className="app-actions">
          <Button type="submit" variant="primary" busy={busy}>
            Create key
          </Button>
          {props.onCancel && <Button onClick={props.onCancel}>Cancel</Button>}
        </div>
      </form>
    </Card>
  );
}
