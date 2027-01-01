import { type FormEvent, useState } from 'react';
import { type AlertChannel, type AlertKind, type Alerts, call, type Project, post } from '../api';
import {
  Banner,
  Button,
  Card,
  Checkbox,
  CodeBlock,
  CopyField,
  Dialog,
  Field,
  Icon,
  IconButton,
  Input,
  LoadingCard,
  PasswordInput,
  Select,
} from '../components';
import { useAction, useGet } from '../hooks';
import { useNotify } from '../session';
import { ALERTS_GUIDE } from '../setup-guides';
import { timeAgo } from '../time';

interface TargetField {
  id: string;
  label: string;
  help?: string;
  placeholder?: string;
  isSecret?: boolean;
  isOptional?: boolean;
}

const url = (help: string, placeholder: string): TargetField => ({
  id: 'url',
  label: 'Webhook address',
  help: `${help} Anyone who has the address can post there, so it is treated like a password.`,
  placeholder,
  isSecret: true,
});

const KINDS: Record<AlertKind, { label: string; service: string; fields: TargetField[] }> = {
  slack: {
    label: 'Slack or a similar chat',
    service: 'the chat service',
    fields: [
      url(
        'Create an incoming webhook in Slack, or in a tool that takes Slack’s format, such as Mattermost or Zulip.',
        'https://hooks.slack.com/…',
      ),
    ],
  },
  discord: {
    label: 'Discord',
    service: 'Discord',
    fields: [
      url(
        'In Discord: Edit channel > Integrations > Webhooks.',
        'https://discord.com/api/webhooks/…',
      ),
    ],
  },
  teams: {
    label: 'Microsoft Teams',
    service: 'Microsoft Teams',
    fields: [
      url(
        'In Teams: Workflows > a template that posts to a channel when a webhook request is received.',
        'https://…',
      ),
    ],
  },
  ntfy: {
    label: 'ntfy, to your phone',
    service: 'the ntfy server',
    fields: [
      {
        id: 'url',
        label: 'Topic address',
        help: 'On ntfy.sh anyone who guesses the topic can read it, so choose a long random name.',
        placeholder: 'https://ntfy.sh/my-long-random-topic',
        isSecret: true,
      },
      {
        id: 'token',
        label: 'Access token, optional',
        help: 'For a topic that needs a login.',
        isSecret: true,
        isOptional: true,
      },
    ],
  },
  email: {
    label: 'Email',
    service: 'your mail service and the people you name',
    fields: [
      { id: 'host', label: 'Mail server (SMTP)', placeholder: 'smtp.gmail.com' },
      {
        id: 'port',
        label: 'Port',
        help: 'Usually 465 or 587. The connection is always encrypted.',
        placeholder: '465',
      },
      {
        id: 'username',
        label: 'User name',
        help: 'What you log in to the mail server with. For Gmail and most others, your full email address.',
        placeholder: 'you@example.com',
      },
      {
        id: 'password',
        label: 'Password or key',
        help: 'For Gmail, an app password. See the note above.',
        isSecret: true,
      },
      {
        id: 'from',
        label: 'From',
        help: 'The sender people see. Usually the same address as the user name.',
        placeholder: 'you@example.com',
      },
    ],
  },
  webhook: {
    label: 'Webhook, for other tools',
    service: 'the service at that address',
    fields: [
      url(
        'It gets JSON, signed as standardwebhooks.com describes.',
        'https://example.com/bugtrail',
      ),
    ],
  },
};

const EMAIL_START = { port: '465' };
const MAX_RECIPIENTS = 5;
const looksLikeEmail = (text = '') => /^\S+@\S+$/.test(text);

function targetOf(kind: AlertKind, typed: Record<string, string>, recipients: string[]) {
  if (kind !== 'email') return Object.fromEntries(Object.entries(typed).filter(([, v]) => v));
  const to = [...new Set(recipients.map((address) => address.trim()).filter(Boolean))];
  return { ...typed, port: Number(typed.port), to };
}

/** One box for each address, up to the most a channel may have. */
function Recipients(props: { value: string[]; onChange: (value: string[]) => void }) {
  const { value, onChange } = props;
  return (
    <fieldset className="app-recipients">
      <legend>Recipients, up to {MAX_RECIPIENTS}</legend>
      {value.map((address, i) => (
        // The boxes have no identity of their own: only their order counts.
        <div key={i}>
          <Input
            type="email"
            required
            aria-label={`Email address ${i + 1}`}
            placeholder="teammate@example.com"
            value={address}
            onChange={(event) =>
              onChange(value.map((old, j) => (j === i ? event.target.value : old)))
            }
          />
          {value.length > 1 && (
            <IconButton
              icon="x"
              label={`Remove address ${i + 1}`}
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            />
          )}
        </div>
      ))}
      <div>
        {value.length < MAX_RECIPIENTS ? (
          <Button size="sm" icon="plus" onClick={() => onChange([...value, ''])}>
            Add another address
          </Button>
        ) : (
          <span className="bt-muted">
            That is the most for one channel. For more people, use a mailing list.
          </span>
        )}
      </div>
      <span className="bt-muted">They all see each other’s address in the email.</span>
    </fieldset>
  );
}

export function AlertSettings({ project }: { project: Project }) {
  const path = `projects/${project.id}/alerts`;
  const alerts = useGet<Alerts>(path);
  const notify = useNotify();
  const adding = useAction();
  const [kind, setKind] = useState<AlertKind>('slack');
  const [name, setName] = useState('');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [recipients, setRecipients] = useState(['']);
  const [includeMessage, setIncludeMessage] = useState(true);
  const [signingSecret, setSigningSecret] = useState<string | null>(null);
  if (!alerts.data) return <LoadingCard />;
  const { items, canStore, canEmail, maxPerHour } = alerts.data;
  const { fields, service } = KINDS[kind];

  function choose(next: AlertKind) {
    setKind(next);
    setTyped(next === 'email' ? EMAIL_START : {});
    setRecipients(['']);
  }
  function change(id: string, value: string) {
    const next = { ...typed, [id]: value };
    // The sender is usually the login, so it follows along until someone changes it.
    if (
      id === 'username' &&
      (typed.from ?? '') === (looksLikeEmail(typed.username) ? typed.username : '')
    ) {
      next.from = looksLikeEmail(value) ? value : '';
    }
    setTyped(next);
  }
  function add(event: FormEvent) {
    event.preventDefault();
    void adding.run(async () => {
      const added = await post<AlertChannel & { signingSecret: string | null }>(path, {
        kind,
        name,
        includeMessage,
        target: targetOf(kind, typed, recipients),
      });
      setSigningSecret(added.signingSecret);
      setName('');
      choose(kind);
      alerts.reload();
      notify(`“${added.name}” is saved. Send a test to see whether it works.`);
    });
  }

  return (
    <>
      <Card title="Get told about new errors">
        <div className="app-stack">
          <span className="bt-muted">
            Each channel hears about an error that was never seen before, and about a resolved one
            that comes back. Repeats send nothing. After {maxPerHour} alerts in an hour, the rest
            are held back and summed up in one.
          </span>
          {signingSecret && (
            <div className="app-stack">
              <CopyField label="Signing secret of the webhook" value={signingSecret} secret />
              <span className="bt-muted">
                Use it to check that a request came from Bugtrail. Copy it now. It is not shown
                again.
              </span>
            </div>
          )}
          {items.length === 0 ? (
            <span className="bt-muted">No channels yet. Add one below.</span>
          ) : (
            <ul className="app-list">
              {items.map((channel) => (
                <Channel
                  key={channel.id}
                  channel={channel}
                  path={`${path}/${channel.id}`}
                  onChange={alerts.reload}
                />
              ))}
            </ul>
          )}
        </div>
      </Card>
      {!canStore ? (
        <Card title="Add a channel">
          <div className="app-stack">
            <Banner title="Bugtrail needs an encryption key first">
              Webhook addresses and mail passwords are stored encrypted, and this Bugtrail has no
              key for that yet. Whoever runs it can create one, in the Bugtrail folder:
            </Banner>
            <CodeBlock label="Creates the key" code="npx bugtrail secret --remote" />
          </div>
        </Card>
      ) : (
        <Card title="Add a channel">
          <form className="app-stack" onSubmit={add}>
            <div className="app-row">
              <Field label="Send to">
                <Select
                  value={kind}
                  onChange={(event) => choose(event.target.value as AlertKind)}
                  options={(Object.keys(KINDS) as AlertKind[])
                    .filter((id) => canEmail || id !== 'email')
                    .map((id) => ({ value: id, label: KINDS[id].label }))}
                />
              </Field>
              <Field label="Name">
                <Input
                  required
                  maxLength={100}
                  placeholder="team chat"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </Field>
            </div>
            {kind === 'email' && (
              <Banner title="Your own mail service, with a password made only for this">
                For Gmail, turn on 2-Step Verification and create an app password; your normal
                password does not work. An app password can also read that mailbox, so a separate
                account, or a mail service with a key that can only send, is safer.
              </Banner>
            )}
            <div className="app-columns">
              {fields.map(({ id, label, help, placeholder, isSecret, isOptional }) => {
                const Box = isSecret ? PasswordInput : Input;
                return (
                  <Field key={id} label={label} help={help}>
                    <Box
                      required={!isOptional}
                      autoComplete={isSecret ? 'new-password' : 'off'}
                      placeholder={placeholder}
                      value={typed[id] ?? ''}
                      onChange={(event) => change(id, event.target.value)}
                    />
                  </Field>
                );
              })}
            </div>
            {kind === 'email' && <Recipients value={recipients} onChange={setRecipients} />}
            <div className="app-choice">
              <Checkbox
                label="Include the error’s message"
                checked={includeMessage}
                onChange={(event) => setIncludeMessage(event.target.checked)}
              />
              <div>
                <b>Include the error’s message</b>
                <span className="bt-muted">
                  Messages can hold private data that Bugtrail did not recognise. Without it, an
                  alert only has the kind of error and the place in your code.
                </span>
              </div>
            </div>
            <Banner title="What leaves Bugtrail, and what is stored">
              Alerts go to {service}, outside your own database. Each one holds the project’s name,
              the kind of error, the place in your code, the platform, release, environment and
              time, and a link
              {includeMessage && ', and the error’s message'}. It never holds user IDs, IP addresses
              or stack traces. What you enter here is stored encrypted in your database, with a key
              kept apart from it, and is not shown again, not even to you. Whoever controls your
              Cloudflare account can still decrypt it.{' '}
              <a href={ALERTS_GUIDE} target="_blank" rel="noreferrer">
                Read the guide
              </a>
            </Banner>
            {adding.error && <Banner tone="danger" title={adding.error} />}
            <div>
              <Button type="submit" variant="primary" busy={adding.busy}>
                Add channel
              </Button>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}

function Channel(props: { channel: AlertChannel; path: string; onChange: () => void }) {
  const { channel, path, onChange } = props;
  const notify = useNotify();
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState(false);

  const test = () =>
    run(async () => {
      const { problem } = await post<{ problem: string | null }>(`${path}/test`);
      notify(problem ? `The test failed. ${problem}` : `A test was sent to “${channel.name}”`);
      onChange();
    });
  const remove = () =>
    run(async () => {
      await call('DELETE', path);
      setAsking(false);
      onChange();
    });

  return (
    <li>
      <div className="app-item">
        <Icon name={channel.lastError ? 'circle-alert' : 'zap'} />
        <div>
          <b>{channel.name}</b>
          <span className="bt-muted">
            {KINDS[channel.kind].label.replace(/,.*| or .*/, '')} · {channel.hint}
            {!channel.includeMessage && ' · without messages'}
            {channel.lastAt && !channel.lastError && ` · last sent ${timeAgo(channel.lastAt)}`}
          </span>
          {channel.lastError && channel.lastAt && (
            <span className="app-bad">
              Failed {timeAgo(channel.lastAt)}: {channel.lastError}
            </span>
          )}
          {error && <span className="app-bad">{error}</span>}
        </div>
      </div>
      <span className="app-actions">
        <Button size="sm" busy={busy} onClick={test}>
          Send test
        </Button>
        <Button size="sm" onClick={() => setAsking(true)}>
          Delete
        </Button>
      </span>
      {asking && (
        <Dialog
          title={`Delete “${channel.name}”?`}
          confirmLabel="Delete channel"
          tone="danger"
          busy={busy}
          onConfirm={remove}
          onClose={() => setAsking(false)}
        >
          <p>
            It gets no more alerts, and its address and password are removed from Bugtrail. Also
            revoke them in the other service if nothing else uses them.
          </p>
        </Dialog>
      )}
    </li>
  );
}
