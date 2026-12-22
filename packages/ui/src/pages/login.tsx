import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { type ApiError, acceptInvitation, logIn, type Me, post } from '../api';
import { Banner, Button, EmptyState, Field, Input, LoadingCard, Logo } from '../components';
import { useAction } from '../hooks';

const MIN_PASSWORD = 10;

const MIDDLE = 320;
const MEET = 400;
const TRAILS = [-40, 60, 150, 235, 320, 405, 490, 580, 680].map(
  (y) => `M-20 ${y}H60C240 ${y} 230 ${MIDDLE} ${MEET} ${MIDDLE}`,
);
const AWAY = `M${MEET} ${MIDDLE}H760`;

/** Many errors come in and leave as one issue: what the logo stands for. */
function Trails() {
  return (
    <div className="app-trails" aria-hidden="true">
      <svg viewBox="0 0 640 640" preserveAspectRatio="xMidYMid slice">
        {[...TRAILS, AWAY].map((path) => (
          <path key={path} d={path} />
        ))}
        {TRAILS.map((path, i) => (
          <path
            key={path}
            className="app-spark"
            d={path}
            pathLength={1}
            style={{ animationDelay: `${((i * 7) % 9) * 0.55}s` }}
          />
        ))}
        <circle className="app-halo" cx={MEET} cy={MIDDLE} r={34} />
        <circle cx={MEET} cy={MIDDLE} r={13} />
      </svg>
      <p>
        A thousand errors,
        <br />
        one thing to fix.
      </p>
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="app-login">
      <div className="app-loginform">
        <Logo size={26} />
        <div>{children}</div>
      </div>
      <Trails />
    </main>
  );
}

export function LoginPage({ onLogin }: { onLogin: (me: Me) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => onLogin(await logIn(email, password)));
  }
  return (
    <Frame>
      <h1>Log in</h1>
      <p>Welcome back to Bugtrail.</p>
      <form onSubmit={submit}>
        {error && <Banner tone="danger" title={error} />}
        <Field label="Email">
          <Input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field label="Password">
          <Input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Button type="submit" variant="primary" busy={busy}>
          Log in
        </Button>
        <p className="bt-muted app-small">
          No account, or forgot your password? Ask whoever runs this Bugtrail for a new link.
        </p>
      </form>
    </Frame>
  );
}

interface Invitation {
  email: string;
  name: string;
  isReset: boolean;
}

export function InvitePage({ token, onLogin }: { token: string; onLogin: (me: Me) => void }) {
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    post<Invitation>('auth/invite', { token })
      .then((found) => {
        setInvitation(found);
        setName(found.name);
      })
      .catch((error: ApiError) => setProblem(error.message));
  }, [token]);

  if (problem) {
    return (
      <Frame>
        <EmptyState icon="circle-alert" title={problem}>
          Ask whoever sent you the link for a new one.
        </EmptyState>
      </Frame>
    );
  }
  if (!invitation) {
    return (
      <Frame>
        <LoadingCard />
      </Frame>
    );
  }

  const tooShort = password.length > 0 && password.length < MIN_PASSWORD;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!invitation || password.length < MIN_PASSWORD) return;
    const { email } = invitation;
    void run(async () => onLogin(await acceptInvitation({ token, email }, name, password)));
  }
  return (
    <Frame>
      <h1>{invitation.isReset ? 'Choose a new password' : 'Join Bugtrail'}</h1>
      <p>
        {invitation.isReset ? 'You are logged in right after.' : 'Create your account to start.'}
      </p>
      <form onSubmit={submit}>
        {error && <Banner tone="danger" title={error} />}
        <Field label="Email">
          <Input type="email" autoComplete="username" readOnly value={invitation.email} />
        </Field>
        <Field label="Your name" help="Shown next to the status changes you make.">
          <Input
            autoComplete="name"
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field
          label="Password"
          help={`At least ${MIN_PASSWORD} characters. A few unrelated words work well.`}
          error={tooShort ? `Use at least ${MIN_PASSWORD} characters.` : undefined}
        >
          <Input
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Button type="submit" variant="primary" busy={busy}>
          {invitation.isReset ? 'Save password' : 'Create account'}
        </Button>
      </form>
    </Frame>
  );
}
