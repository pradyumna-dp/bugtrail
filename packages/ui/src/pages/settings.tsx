import { type FormEvent, useState } from 'react';
import {
  type AuditEntry,
  call,
  isExpired,
  type Key,
  type Member,
  type Person,
  type Privacy,
  type Project,
  type ProjectLimits,
  post,
  type Role,
  type Status,
  serviceUrl,
} from '../api';
import {
  Avatar,
  Banner,
  Button,
  Card,
  Checkbox,
  CopyButton,
  CopyField,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  LoadingCard,
  PageHeader,
  Select,
  StatusChip,
  Tabs,
} from '../components';
import { useAction, useGet } from '../hooks';
import { href, navigate } from '../router';
import { useNotify, useSession } from '../session';
import { PRIVACY_GUIDE } from '../setup-guides';
import { exactTime, timeAgo, timeUntil } from '../time';
import { AlertSettings } from './alerts';

const TABS = [
  { id: 'keys', label: 'Keys' },
  { id: 'statuses', label: 'Statuses' },
  { id: 'people', label: 'People' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'general', label: 'General' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'data', label: 'Delete data' },
  { id: 'activity', label: 'Activity' },
] as const;
type Tab = (typeof TABS)[number]['id'];

export function SettingsPage({ project, tab }: { project: Project; tab: string | undefined }) {
  const current = TABS.find(({ id }) => id === tab)?.id ?? 'keys';
  if (project.role !== 'admin') {
    return (
      <>
        <PageHeader title="Settings" />
        <div className="bt-card">
          <EmptyState icon="settings" title="Only admins can change this project">
            You are a {project.role} of {project.name}.
          </EmptyState>
        </div>
      </>
    );
  }
  return (
    <div className="app-stack app-narrow">
      <PageHeader title="Settings" note={`For ${project.name}`} />
      <Tabs<Tab>
        label="Settings"
        tabs={TABS}
        value={current}
        onChange={(id) => navigate(href(['p', project.id, 'settings', id]))}
      />
      {current === 'keys' && <Keys project={project} />}
      {current === 'statuses' && <Statuses project={project} />}
      {current === 'people' && <People project={project} />}
      {current === 'alerts' && <AlertSettings project={project} />}
      {current === 'general' && <General project={project} />}
      {current === 'privacy' && <PrivacySettings project={project} />}
      {current === 'data' && <DeleteData project={project} />}
      {current === 'activity' && <Activity project={project} />}
    </div>
  );
}

const DAY_MS = 86_400_000;
/** From here on, a key that ends is pointed out. */
const EXPIRES_SOON_MS = 14 * DAY_MS;
const LIFETIMES = [
  { value: '', label: 'Never' },
  { value: '7', label: 'After 7 days' },
  { value: '30', label: 'After 30 days' },
  { value: '90', label: 'After 90 days' },
  { value: '365', label: 'After a year' },
];

function KeyExpiry({ item }: { item: Key }) {
  if (item.expiresAt === null || item.revokedAt !== null) return null;
  if (isExpired(item)) return <b> · expired {timeAgo(item.expiresAt)}</b>;
  const text = ` · stops working ${timeUntil(item.expiresAt)}`;
  return item.expiresAt - Date.now() < EXPIRES_SOON_MS ? <b>{text}</b> : text;
}

function Keys({ project }: { project: Project }) {
  const path = `projects/${project.id}/keys`;
  const keys = useGet<{ items: Key[] }>(path);
  const notify = useNotify();
  const adding = useAction();
  const revoking = useAction();
  const [type, setType] = useState<Key['type']>('ingest');
  const [name, setName] = useState('');
  const [origins, setOrigins] = useState('');
  const [apps, setApps] = useState('');
  const [triage, setTriage] = useState(true);
  const [setup, setSetup] = useState(false);
  const [lifetime, setLifetime] = useState('');
  const { me } = useSession();
  const [created, setCreated] = useState<(Key & { key: string }) | null>(null);
  const [leaving, setLeaving] = useState<Key | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);
  const revoked = keys.data?.items.filter((key) => key.revokedAt).length ?? 0;

  function create(event: FormEvent) {
    event.preventDefault();
    void adding.run(async () => {
      const list = (text: string) => text.split(/[\s,]+/).filter(Boolean);
      const limits = { allowedOrigins: list(origins), allowedApps: list(apps) };
      const permissions = [...(triage ? ['triage'] : []), ...(setup ? ['setup'] : [])];
      setCreated(
        await post(path, {
          type,
          name,
          ...(type === 'ingest' && limits),
          ...(type === 'agent' && { permissions }),
          ...(lifetime && {
            expiresAt: new Date(Date.now() + Number(lifetime) * DAY_MS).toISOString(),
          }),
        }),
      );
      setName('');
      setOrigins('');
      setApps('');
      keys.reload();
    });
  }
  async function revoke(key: Key) {
    if (await revoking.run(() => post(`${path}/${key.id}/revoke`))) {
      setLeaving(null);
      setCreated((shown) => (shown?.id === key.id ? null : shown));
      notify(`“${key.name}” no longer works`);
      keys.reload();
    }
  }

  return (
    <>
      {created && (
        <Card title={`“${created.name}” is ready`}>
          <div className="app-stack">
            <CopyField
              label={
                {
                  ingest: 'Ingest key. It is public, so it may ship in your app.',
                  read: 'Read key. Keep it secret: it can read every error of this project.',
                  agent: 'Agent key. Keep it secret, and out of files you commit.',
                }[created.type]
              }
              value={created.key}
              secret={created.type !== 'ingest'}
            />
            {created.type === 'agent' && (
              <CopyField
                label="Connect your coding agent to this address, with the key as a Bearer token"
                value={`${serviceUrl()}/mcp`}
              />
            )}
            {created.type !== 'ingest' && (
              <span className="bt-muted">Copy it now. It is not shown again.</span>
            )}
          </div>
        </Card>
      )}
      <Card title="New key">
        <form className="app-stack" onSubmit={create}>
          <div className="app-row">
            <Field label="Kind">
              <Select
                value={type}
                onChange={(event) => setType(event.target.value as Key['type'])}
                options={[
                  { value: 'ingest', label: 'Ingest: apps send errors' },
                  { value: 'read', label: 'Read: scripts read errors' },
                  { value: 'agent', label: 'Agent: a coding agent fixes bugs' },
                ]}
              />
            </Field>
            <Field label="Name">
              <Input
                required
                maxLength={100}
                placeholder={{ ingest: 'web', read: 'weekly report', agent: 'claude code' }[type]}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
          </div>
          <Field
            label="Stops working"
            help={
              type === 'ingest'
                ? 'Apps that use the key stop reporting then, so choose Never unless you will replace it.'
                : undefined
            }
          >
            <Select
              value={lifetime}
              onChange={(event) => setLifetime(event.target.value)}
              options={LIFETIMES}
            />
          </Field>
          {type === 'agent' && (
            <div className="app-stack">
              <span className="bt-muted">It can always read the errors of this project.</span>
              <div className="app-row">
                <Checkbox
                  label="May change the status of issues"
                  checked={triage}
                  onChange={(event) => setTriage(event.target.checked)}
                />
                <span>May change the status of issues</span>
              </div>
              {me.isOwner && (
                <div className="app-row">
                  <Checkbox
                    label="May create projects and ingest keys"
                    checked={setup}
                    onChange={(event) => setSetup(event.target.checked)}
                  />
                  <span>May create projects and ingest keys</span>
                </div>
              )}
            </div>
          )}
          {type === 'ingest' && (
            <>
              <Field
                label="Web addresses that may use it"
                help="Such as https://shop.example.com. Separate several with commas. Empty means anywhere."
              >
                <Input value={origins} onChange={(event) => setOrigins(event.target.value)} />
              </Field>
              <Field
                label="Android apps that may use it"
                help="Package names, such as com.example.shop. Give the Android app its own key: with a name here, events from anything else are refused."
              >
                <Input value={apps} onChange={(event) => setApps(event.target.value)} />
              </Field>
            </>
          )}
          {adding.error && <Banner tone="danger" title={adding.error} />}
          <div>
            <Button type="submit" variant="primary" busy={adding.busy}>
              Create key
            </Button>
          </div>
        </form>
      </Card>
      {!keys.data ? (
        <LoadingCard />
      ) : (
        <Card title="Keys">
          <ul className="app-list">
            {keys.data.items
              .filter((key) => showRevoked || !key.revokedAt)
              .map((key) => (
                <li
                  key={key.id}
                  className={key.revokedAt || isExpired(key) ? 'app-faded' : undefined}
                >
                  <div className="app-item">
                    <Icon name={key.type === 'ingest' ? 'zap' : 'key'} />
                    <div>
                      <b>{key.name}</b>
                      <span className="bt-muted">
                        {{ ingest: 'Ingest', read: 'Read', agent: 'Agent' }[key.type]} · created{' '}
                        {timeAgo(key.createdAt)}
                        {key.type === 'agent' && ` · may ${key.permissions?.join(', ')}`}
                        {key.projectIds.length === 0 && ' · covers no project'}
                        {key.type === 'ingest' &&
                          ` · ${
                            [...(key.allowedOrigins ?? []), ...(key.allowedApps ?? [])].join(
                              ', ',
                            ) || 'usable from anywhere'
                          }`}
                        <KeyExpiry item={key} />
                      </span>
                    </div>
                  </div>
                  {key.revokedAt ? (
                    <span className="bt-muted">Revoked {timeAgo(key.revokedAt)}</span>
                  ) : (
                    <span className="app-actions">
                      {key.publicKey && <CopyButton text={key.publicKey} />}
                      <Button size="sm" onClick={() => setLeaving(key)}>
                        Revoke
                      </Button>
                    </span>
                  )}
                </li>
              ))}
          </ul>
          {revoked === keys.data.items.length && !showRevoked && (
            <span className="bt-muted">No key is in use. Create one above.</span>
          )}
          {revoked > 0 && (
            <div className="app-gap">
              <Button size="sm" variant="ghost" onClick={() => setShowRevoked(!showRevoked)}>
                {showRevoked ? 'Hide revoked keys' : `Show revoked keys (${revoked})`}
              </Button>
            </div>
          )}
        </Card>
      )}
      {leaving && (
        <Dialog
          title={`Revoke “${leaving.name}”?`}
          confirmLabel="Revoke key"
          tone="danger"
          busy={revoking.busy}
          onConfirm={() => revoke(leaving)}
          onClose={() => setLeaving(null)}
        >
          <p>
            Whatever uses this key stops working within a minute. This cannot be undone; you would
            have to create a new key.
          </p>
          {revoking.error && <Banner tone="danger" title={revoking.error} />}
        </Dialog>
      )}
    </>
  );
}

function Statuses({ project }: { project: Project }) {
  const path = `projects/${project.id}/statuses`;
  const statuses = useGet<{ items: Status[] }>(path);
  const { busy, error, run } = useAction();
  const [label, setLabel] = useState('');
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);

  const change = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      statuses.reload();
    });

  if (!statuses.data) return <LoadingCard />;
  return (
    <Card title="Statuses">
      <div className="app-stack">
        <span className="bt-muted">
          Rename any of them, or add your own, such as “Waiting on vendor”. Bugtrail itself sets
          Regressed when a resolved issue comes back in a newer release.
        </span>
        {error && <Banner tone="danger" title={error} />}
        <ul className="app-list">
          {statuses.data.items.map((status) => (
            <li key={status.id}>
              {editing?.id === status.id ? (
                <form
                  className="app-row"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void change(() =>
                      call('PATCH', `${path}/${status.id}`, { label: editing.label }),
                    ).then((saved) => saved && setEditing(null));
                  }}
                >
                  <Input
                    aria-label={`New name for ${status.label}`}
                    autoFocus
                    required
                    maxLength={18}
                    value={editing.label}
                    onChange={(event) => setEditing({ id: status.id, label: event.target.value })}
                  />
                  <Button type="submit" variant="primary" busy={busy}>
                    Save
                  </Button>
                  <Button onClick={() => setEditing(null)}>Cancel</Button>
                </form>
              ) : (
                <>
                  <StatusChip status={status} />
                  <span className="app-actions">
                    <IconButton
                      icon="pencil"
                      label={`Rename ${status.label}`}
                      onClick={() => setEditing(status)}
                    />
                    {!status.isBuiltIn && (
                      <IconButton
                        icon="trash-2"
                        label={`Delete ${status.label}`}
                        disabled={busy}
                        onClick={() => change(() => call('DELETE', `${path}/${status.id}`))}
                      />
                    )}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
        <form
          className="app-row"
          onSubmit={(event) => {
            event.preventDefault();
            void change(() => post(path, { label })).then((saved) => saved && setLabel(''));
          }}
        >
          <Input
            aria-label="Name of a new status"
            placeholder="Waiting on vendor"
            required
            maxLength={18}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
          <Button type="submit" icon="plus" busy={busy}>
            Add status
          </Button>
        </form>
      </div>
    </Card>
  );
}

const ROLE_OPTIONS = [
  { value: 'viewer', label: 'Viewer: can look' },
  { value: 'member', label: 'Member: can change statuses' },
  { value: 'admin', label: 'Admin: can change settings' },
];
const inviteLink = (token: string) =>
  `${document.baseURI.replace(/[?#].*$/, '')}${href(['invite', token])}`;

function People({ project }: { project: Project }) {
  const { me } = useSession();
  const notify = useNotify();
  const path = `projects/${project.id}/members`;
  const members = useGet<{ items: Member[] }>(path);
  const everyone = useGet<{ items: Person[] }>(me.isOwner ? 'users' : null);
  const { busy, error, run } = useAction();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [leaving, setLeaving] = useState<Person | null>(null);

  function reload() {
    members.reload();
    everyone.reload();
  }
  function invite(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const added = await post<Member & { inviteToken: string | null }>(path, { email, role });
      if (added.inviteToken) setLink({ email: added.email, url: inviteLink(added.inviteToken) });
      else {
        setLink(null);
        notify(`${added.name} now has access`);
      }
      setEmail('');
      reload();
    });
  }
  const reset = (person: Person) =>
    run(async () => {
      const { inviteToken } = await post<{ inviteToken: string }>(`users/${person.id}/reset`);
      setLink({ email: person.email, url: inviteLink(inviteToken) });
    });

  return (
    <>
      <Card title="Add someone">
        <form className="app-stack" onSubmit={invite}>
          <div className="app-row">
            <Field label="Email">
              <Input
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field label="Role">
              <Select
                value={role}
                onChange={(event) => setRole(event.target.value as Role)}
                options={ROLE_OPTIONS}
              />
            </Field>
            <Button type="submit" variant="primary" busy={busy}>
              Add
            </Button>
          </div>
          {error && <Banner tone="danger" title={error} />}
        </form>
        {link && (
          <div className="app-stack app-gap">
            <CopyField label={`Link for ${link.email}`} value={link.url} />
            <span className="bt-muted">
              Bugtrail sends no email, so pass this on yourself. Whoever opens it chooses the
              password. It works once, for 7 days.
            </span>
          </div>
        )}
      </Card>
      {!members.data ? (
        <LoadingCard />
      ) : (
        <Card title={`People in ${project.name}`}>
          <ul className="app-list">
            {members.data.items.map((member) => (
              <li key={member.id}>
                <PersonName person={member} me={me.id} />
                {member.isOwner ? (
                  <span className="bt-muted">Owner</span>
                ) : (
                  <span className="app-actions">
                    <Select
                      aria-label={`Role of ${member.name}`}
                      value={member.role}
                      disabled={busy}
                      onChange={(event) =>
                        run(async () => {
                          await call('PUT', `${path}/${member.id}`, { role: event.target.value });
                          reload();
                        })
                      }
                      options={ROLE_OPTIONS.map(({ value, label }) => ({
                        value,
                        label: label.replace(/:.*/, ''),
                      }))}
                    />
                    <IconButton
                      icon="x"
                      label={`Remove ${member.name} from this project`}
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await call('DELETE', `${path}/${member.id}`);
                          notify(`${member.name} no longer has access to ${project.name}`);
                          reload();
                        })
                      }
                    />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {everyone.data && (
        <Card title="Everyone with an account">
          <ul className="app-list">
            {everyone.data.items.map((person) => (
              <li key={person.id}>
                <PersonName person={person} me={me.id} />
                <span className="app-actions">
                  <Button size="sm" disabled={busy} onClick={() => reset(person)}>
                    {person.isPending ? 'New invitation' : 'Reset password'}
                  </Button>
                  {person.id !== me.id && (
                    <IconButton
                      icon="trash-2"
                      label={`Delete the account of ${person.name}`}
                      onClick={() => setLeaving(person)}
                    />
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {leaving && (
        <Dialog
          title={`Delete the account of ${leaving.name}?`}
          confirmLabel="Delete account"
          tone="danger"
          busy={busy}
          onConfirm={() =>
            run(async () => {
              await call('DELETE', `users/${leaving.id}`);
              setLeaving(null);
              reload();
            })
          }
          onClose={() => setLeaving(null)}
        >
          <p>
            {leaving.email} is logged out and loses access to every project. Status changes they
            made keep their name.
          </p>
        </Dialog>
      )}
    </>
  );
}

function PersonName({ person, me }: { person: Person; me: string }) {
  return (
    <div className="app-item">
      <Avatar name={person.name} id={person.id} round />
      <div>
        <b>
          {person.name}
          {person.id === me && ' (you)'}
        </b>
        <span className="bt-muted">
          {person.email}
          {person.isPending && ' · invited, has not joined yet'}
        </span>
      </div>
    </div>
  );
}

function General({ project }: { project: Project }) {
  const { reloadProjects } = useSession();
  const notify = useNotify();
  const [name, setName] = useState(project.name);
  const { busy, error, run } = useAction();
  return (
    <>
      <Card title="Name">
        <form
          className="app-row"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await call('PATCH', `projects/${project.id}`, { name });
              reloadProjects();
              notify('Name saved');
            });
          }}
        >
          <Input
            aria-label="Project name"
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" variant="primary" busy={busy} disabled={name === project.name}>
            Save
          </Button>
        </form>
        {error && <Banner tone="danger" title={error} />}
      </Card>
      <Card title="Connect an app">
        <div className="app-stack">
          <span className="bt-muted">See the key and the code to paste into your app.</span>
          <div>
            <Button onClick={() => navigate(href(['p', project.id, 'setup']))}>Open setup</Button>
          </div>
        </div>
      </Card>
      <Limits project={project} />
      <DeleteProject project={project} />
    </>
  );
}

const LIMIT_FIELDS = [
  { id: 'maxEventsPerDay', label: 'Events a day', max: undefined },
  { id: 'eventDays', label: 'Days to keep events', max: 3650 },
  { id: 'samplePercent', label: 'Sampling, percent kept', max: 100 },
] as const;

function Limits({ project }: { project: Project }) {
  const path = `projects/${project.id}/limits`;
  const { data, reload } = useGet<ProjectLimits>(path);
  const notify = useNotify();
  const { busy, error, run } = useAction();
  // Only what was typed; the rest shows what is saved.
  const [typed, setTyped] = useState<Partial<Record<keyof ProjectLimits['limits'], string>>>({});
  if (!data) return <LoadingCard />;
  const shown = (id: keyof ProjectLimits['limits']) => typed[id] ?? String(data.limits[id] ?? '');

  return (
    <Card title="Limits and retention">
      <form
        className="app-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const body = Object.fromEntries(
              LIMIT_FIELDS.map(({ id }) => [id, shown(id) === '' ? null : Number(shown(id))]),
            );
            await call('PUT', path, body);
            setTyped({});
            reload();
            notify('Limits saved. They apply within a minute.');
          });
        }}
      >
        <span className="bt-muted">
          Leave a box empty to follow <code>bugtrail.config.ts</code>. With sampling below 100, a
          rare error may not be stored at all.
        </span>
        <div className="app-row">
          {LIMIT_FIELDS.map(({ id, label, max }) => (
            <Field key={id} label={label}>
              <Input
                type="number"
                min={1}
                max={max}
                placeholder={`${data.defaults[id]}`}
                value={shown(id)}
                onChange={(event) => setTyped({ ...typed, [id]: event.target.value })}
              />
            </Field>
          ))}
        </div>
        {error && <Banner tone="danger" title={error} />}
        <div>
          <Button type="submit" variant="primary" busy={busy}>
            Save limits
          </Button>
        </div>
      </form>
    </Card>
  );
}

function DeleteProject({ project }: { project: Project }) {
  const { reloadProjects } = useSession();
  const notify = useNotify();
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');

  const remove = () =>
    run(async () => {
      // A large project is deleted over several requests.
      let done = false;
      while (!done) {
        ({ done } = await call<{ done: boolean }>('DELETE', `projects/${project.id}`, {
          name: typed,
        }));
      }
      notify(`“${project.name}” was deleted`);
      navigate(href(['projects']));
      reloadProjects();
    });

  return (
    <Card title="Delete the project">
      <div className="app-stack">
        <span className="bt-muted">
          Removes its errors, keys, source maps and settings. Apps that send to it get an error.
        </span>
        <div>
          <Button variant="danger" onClick={() => setAsking(true)}>
            Delete project
          </Button>
        </div>
      </div>
      {asking && (
        <Dialog
          title={`Delete “${project.name}”?`}
          confirmLabel="Delete for good"
          tone="danger"
          busy={busy}
          disabled={typed !== project.name}
          onConfirm={remove}
          onClose={() => {
            setAsking(false);
            setTyped('');
          }}
        >
          <p>
            This cannot be undone. To confirm, type the project’s name: <b>{project.name}</b>
          </p>
          <div className="app-gap">
            <Input
              aria-label="Name of the project to delete"
              autoFocus
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
          {error && <Banner tone="danger" title={error} />}
        </Dialog>
      )}
    </Card>
  );
}

function PrivacySettings({ project }: { project: Project }) {
  const path = `projects/${project.id}/privacy`;
  const { data, reload } = useGet<Privacy>(path);
  const notify = useNotify();
  const { busy, error, run } = useAction();
  const [changed, setChanged] = useState<Partial<Privacy>>({});
  const [asking, setAsking] = useState(false);
  if (!data) return <LoadingCard />;
  const chosen = { ...data, ...changed };
  const isSame = chosen.storeUserId === data.storeUserId && chosen.storeIp === data.storeIp;

  const save = () =>
    run(async () => {
      await call('PUT', path, chosen);
      setChanged({});
      setAsking(false);
      reload();
      notify('Saved. It applies to new events within a minute.');
    });

  return (
    <Card title="What is kept about people">
      <form
        className="app-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (chosen.storeIp && !data.storeIp) setAsking(true);
          else void save();
        }}
      >
        <div className="app-choice">
          <Checkbox
            label="Keep user IDs"
            checked={chosen.storeUserId}
            onChange={(event) => setChanged({ ...changed, storeUserId: event.target.checked })}
          />
          <div>
            <b>Keep user IDs</b>
            <span className="bt-muted">
              The ID your app passes with setUser. It lets you count affected users, help one of
              them, and delete their data. Use an ID that says nothing by itself, not a name or an
              email.
            </span>
          </div>
        </div>
        <div className="app-choice">
          <Checkbox
            label="Keep IP addresses"
            checked={chosen.storeIp}
            onChange={(event) => setChanged({ ...changed, storeIp: event.target.checked })}
          />
          <div>
            <b>Keep IP addresses</b>
            <span className="bt-muted">
              The address of the browser or device that sent the error. It can help to trace abuse
              or a network problem. Most teams do not need it.
            </span>
          </div>
        </div>
        <Banner title="You decide what to collect, and you answer for it">
          User IDs and IP addresses are personal data under many privacy laws, such as the GDPR.
          Before you keep them, check which laws apply to you, tell your users, and ask for consent
          where that is needed. Bugtrail is a tool that you run yourself. Its authors do not see
          your data, and are not responsible for how you use it. This is not legal advice.{' '}
          <a href={PRIVACY_GUIDE} target="_blank" rel="noreferrer">
            What Bugtrail stores
          </a>
        </Banner>
        <span className="bt-muted">
          Turning one off does not change stored events. They expire as usual, or you can delete
          them under Delete data. The SDKs also send a random install ID, which a web app can turn
          off.
        </span>
        {error && !asking && <Banner tone="danger" title={error} />}
        <div>
          <Button type="submit" variant="primary" busy={busy} disabled={isSame}>
            Save
          </Button>
        </div>
      </form>
      {asking && (
        <Dialog
          title="Keep IP addresses?"
          confirmLabel="Keep them"
          busy={busy}
          onConfirm={save}
          onClose={() => setAsking(false)}
        >
          <p>
            From now on, each error from a browser or device is stored with the IP address it came
            from, and everyone with access to {project.name} can see it. Following the privacy laws
            that apply is up to you.
          </p>
          {error && <Banner tone="danger" title={error} />}
        </Dialog>
      )}
    </Card>
  );
}

const FIND_BY = [
  { value: 'userId', label: 'User ID' },
  { value: 'installId', label: 'Install ID' },
  { value: 'text', label: 'Text in the event' },
];
interface Found {
  events: number;
  issues: number;
}
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function DeleteData({ project }: { project: Project }) {
  const path = `projects/${project.id}/data`;
  const notify = useNotify();
  const { busy, error, run } = useAction();
  const [form, setForm] = useState({ by: 'userId', value: '', from: '', to: '' });
  /** What the last search matched, for exactly the values in the form. */
  const [found, setFound] = useState<Found | null>(null);
  const [asking, setAsking] = useState(false);
  const change = (part: Partial<typeof form>) => {
    setForm({ ...form, ...part });
    setFound(null);
  };
  // Whole days on this computer's clock.
  const filter = () => ({
    [form.by]: form.value,
    ...(form.from && { from: new Date(`${form.from}T00:00:00`).toISOString() }),
    ...(form.to && { to: new Date(`${form.to}T23:59:59.999`).toISOString() }),
  });

  const remove = () =>
    run(async () => {
      // A large number of events is deleted over several requests.
      let events = 0;
      let done = false;
      while (!done) {
        const deleted = await post<Found & { done: boolean }>(`${path}/delete`, filter());
        events += deleted.events;
        done = deleted.done;
      }
      setAsking(false);
      setFound(null);
      setForm({ ...form, value: '' });
      notify(events > 0 ? `${count(events, 'event')} deleted` : 'Forgotten');
    });
  // The count of affected users outlives events, and holds a hash of the ID.
  const canForget = form.by !== 'text' && !form.from && !form.to;

  return (
    <Card title="Delete someone’s data">
      <form
        className="app-stack"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => setFound(await post<Found>(`${path}/search`, filter())));
        }}
      >
        <span className="bt-muted">
          For requests to erase data. Emails are removed before events are stored, so searching for
          one finds nothing. To find an IP address, search for it as text.
        </span>
        <div className="app-row">
          <Field label="Find by">
            <Select
              value={form.by}
              onChange={(event) => change({ by: event.target.value })}
              options={FIND_BY}
            />
          </Field>
          <Field label="Value">
            <Input
              required
              minLength={form.by === 'text' ? 3 : 1}
              maxLength={200}
              value={form.value}
              onChange={(event) => change({ value: event.target.value })}
            />
          </Field>
        </div>
        <div className="app-row">
          <Field label="From day, optional">
            <Input
              type="date"
              value={form.from}
              onChange={(event) => change({ from: event.target.value })}
            />
          </Field>
          <Field label="To day, optional">
            <Input
              type="date"
              value={form.to}
              onChange={(event) => change({ to: event.target.value })}
            />
          </Field>
        </div>
        {error && !asking && <Banner tone="danger" title={error} />}
        <div>
          <Button type="submit" busy={busy}>
            Find events
          </Button>
        </div>
      </form>
      {found && (
        <div className="app-stack app-gap">
          <b>
            {found.events === 0
              ? canForget
                ? 'No events match, but issues may still count this person'
                : 'No events match'
              : `${count(found.events, 'event')} in ${count(found.issues, 'issue')} match`}
          </b>
          {found.events > 0 && (
            <div>
              <Button variant="danger" onClick={() => setAsking(true)}>
                Delete them
              </Button>
            </div>
          )}
          {found.events === 0 && canForget && (
            <div>
              <Button busy={busy} onClick={remove}>
                Forget this ID
              </Button>
            </div>
          )}
        </div>
      )}
      {asking && found && (
        <Dialog
          title={`Delete ${count(found.events, 'event')}?`}
          confirmLabel="Delete for good"
          tone="danger"
          busy={busy}
          onConfirm={remove}
          onClose={() => setAsking(false)}
        >
          <p>
            This cannot be undone. An issue with no other events is deleted too. An app that is
            still sending can add new ones.
          </p>
          {error && <Banner tone="danger" title={error} />}
        </Dialog>
      )}
    </Card>
  );
}

const ACTIONS: Record<string, string> = {
  'data.delete': 'Deleted events',
  'project.create': 'Created the project',
  'project.rename': 'Renamed the project',
  'project.limits': 'Changed the limits',
  'project.privacy': 'Changed what is kept about people',
  'alert.create': 'Added an alert channel',
  'alert.delete': 'Deleted an alert channel',
  'key.create': 'Created a key',
  'key.revoke': 'Revoked a key',
  'member.add': 'Added someone',
  'member.role': 'Changed a role',
  'member.remove': 'Removed someone',
  'status.create': 'Added a status',
  'status.rename': 'Renamed a status',
  'status.delete': 'Deleted a status',
  'status.undo': 'Undid a status change',
};

function Activity({ project }: { project: Project }) {
  const audit = useGet<{ items: AuditEntry[] }>(`projects/${project.id}/audit`);
  if (!audit.data) return <LoadingCard />;
  if (audit.data.items.length === 0) {
    return (
      <div className="bt-card">
        <EmptyState icon="clock" title="Nothing has been changed yet" />
      </div>
    );
  }
  return (
    <Card flush>
      <DataTable
        caption="Changes to this project, newest first"
        columns={[
          { key: 'at', label: 'When' },
          { key: 'actor', label: 'Who' },
          { key: 'action', label: 'What' },
          { key: 'detail', label: 'Detail' },
        ]}
        rows={audit.data.items.map((entry, i) => ({
          id: String(i),
          at: exactTime(entry.at),
          actor: entry.actor,
          action: ACTIONS[entry.action] ?? entry.action,
          detail: entry.detail,
        }))}
      />
    </Card>
  );
}
