import { useCallback, useEffect, useState } from 'react';
import { get, type Me, type Projects, post, whenLoggedOut } from './api';
import { Button, EmptyState, LoadingCard } from './components';
import { useGet, useTheme } from './hooks';
import { HealthPage } from './pages/health';
import { IssuePage } from './pages/issue';
import { IssuesPage } from './pages/issues';
import { InvitePage, LoginPage } from './pages/login';
import { ProjectsPage, SetupPage } from './pages/projects';
import { SettingsPage } from './pages/settings';
import { href, navigate, useLocation } from './router';
import { NoticeArea, SessionProvider, useSession } from './session';
import { type Section, Shell } from './shell';

const LAST_PROJECT = 'bugtrail.project';

export function App() {
  const [theme, setTheme] = useTheme();
  // Undefined until the server has said whether someone is logged in.
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const { path } = useLocation();

  useEffect(() => {
    whenLoggedOut(() => setMe(null));
    get<Me>('auth/me').then(setMe, () => setMe(null));
  }, []);

  if (path[0] === 'invite' && path[1]) {
    return (
      <InvitePage
        token={path[1]}
        onLogin={(person) => {
          setMe(person);
          navigate(href([]), { replace: true });
        }}
      />
    );
  }
  if (me === undefined) return null;
  if (me === null) return <LoginPage onLogin={setMe} />;
  return (
    <NoticeArea>
      <LoggedIn
        me={me}
        theme={theme}
        onTheme={setTheme}
        onLogOut={() => post('auth/logout').finally(() => setMe(null))}
      />
    </NoticeArea>
  );
}

function LoggedIn(
  props: { me: Me } & Pick<Parameters<typeof Shell>[0], 'theme' | 'onTheme' | 'onLogOut'>,
) {
  const { me, ...shell } = props;
  const { data, error, reload } = useGet<Projects>('projects', { everyMs: 60_000 });
  const { path } = useLocation();
  const inPath = path[0] === 'p' ? path[1] : undefined;

  useEffect(() => {
    if (inPath) localStorage.setItem(LAST_PROJECT, inPath);
  }, [inPath]);

  const first = data?.items[0];
  const start = useCallback(() => {
    const last = localStorage.getItem(LAST_PROJECT);
    const project = data?.items.find((p) => p.id === last) ?? first;
    return project ? href(['p', project.id, 'issues']) : href(['projects']);
  }, [data, first]);
  useEffect(() => {
    if (data && path.length === 0) navigate(start(), { replace: true });
  }, [data, path.length, start]);

  if (error && !data) {
    return (
      <EmptyState
        icon="circle-alert"
        title={error.message}
        action={<Button onClick={reload}>Try again</Button>}
      />
    );
  }
  if (!data) return <LoadingCard />;

  const projectId = inPath ?? localStorage.getItem(LAST_PROJECT) ?? first?.id;
  const section: Section =
    path[0] === 'health'
      ? 'health'
      : path[0] !== 'p'
        ? 'projects'
        : path[2] === 'settings' || path[2] === 'setup'
          ? 'settings'
          : 'issues';
  return (
    <SessionProvider
      value={{
        me,
        projects: data.items,
        databases: data.databases ?? [],
        reloadProjects: reload,
      }}
    >
      <Shell section={section} projectId={projectId} {...shell}>
        <CurrentPage />
      </Shell>
    </SessionProvider>
  );
}

function CurrentPage() {
  const { path } = useLocation();
  const { projects } = useSession();
  const address = path.join('/');
  // Another page starts at its top, not where the last one was scrolled to.
  // The braces matter: scrollTo returns a promise in newer browsers, which an effect must not.
  useEffect(() => {
    if (address) window.scrollTo(0, 0);
  }, [address]);
  const [area, id, page, detail] = path;

  if (area === 'health') return <HealthPage />;
  if (area !== 'p') return <ProjectsPage />;
  const project = projects.find((p) => p.id === id);
  if (!project) {
    return (
      <div className="bt-card">
        <EmptyState
          icon="circle-alert"
          title="This project does not exist, or you have no access"
          action={<Button onClick={() => navigate(href(['projects']))}>See your projects</Button>}
        />
      </div>
    );
  }
  // The key starts each project with fresh filters and forms.
  if (page === 'settings') return <SettingsPage key={id} project={project} tab={detail} />;
  if (page === 'setup') return <SetupPage key={id} project={project} />;
  if (detail) return <IssuePage key={detail} project={project} issueId={detail} />;
  return <IssuesPage key={id} project={project} />;
}
