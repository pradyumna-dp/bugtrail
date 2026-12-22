import type { ReactNode } from 'react';
import { formatNumber, Icon, IconButton, Logo, SegmentedControl, Select } from './components';
import type { IconName } from './components/icons';
import type { ThemeChoice } from './hooks';
import { href, navigate } from './router';
import { useSession } from './session';

export type Section = 'issues' | 'projects' | 'health' | 'settings';

interface ShellProps {
  section: Section;
  /** The project on screen, or the last one that was. */
  projectId: string | undefined;
  theme: ThemeChoice;
  onTheme: (theme: ThemeChoice) => void;
  onLogOut: () => void;
  children: ReactNode;
}

export function Shell(props: ShellProps) {
  const { me, projects } = useSession();
  const { projectId, section } = props;
  const project = projects.find((p) => p.id === projectId);

  const items: { id: Section; label: string; icon: IconName; to: string[]; count?: number }[] = [
    ...(project
      ? [
          {
            id: 'issues' as const,
            label: 'Issues',
            icon: 'list' as const,
            to: ['p', project.id, 'issues'],
            count: project.activeIssues,
          },
        ]
      : []),
    { id: 'projects', label: 'Projects', icon: 'layout-grid', to: ['projects'] },
    { id: 'health', label: 'Health', icon: 'activity', to: ['health'] },
    ...(project
      ? [
          {
            id: 'settings' as const,
            label: 'Settings',
            icon: 'settings' as const,
            to: ['p', project.id, 'settings'],
          },
        ]
      : []),
  ];

  const picker = projects.length > 0 && (
    <Select
      aria-label="Project"
      value={project?.id ?? ''}
      onChange={(event) => navigate(href(['p', event.target.value, 'issues']))}
      options={[
        ...(project ? [] : [{ value: '', label: 'Choose a project' }]),
        ...projects.map((p) => ({ value: p.id, label: p.name })),
      ]}
    />
  );
  const theme = (
    <SegmentedControl
      label="Theme"
      value={props.theme}
      onChange={props.onTheme}
      options={[
        { value: 'light', label: 'Light', icon: 'sun', iconOnly: true },
        { value: 'dark', label: 'Dark', icon: 'moon', iconOnly: true },
        { value: 'system', label: 'Same as device', icon: 'monitor', iconOnly: true },
      ]}
    />
  );
  const logOut = <IconButton icon="log-out" label="Log out" onClick={props.onLogOut} />;

  return (
    <div className="bt-shell">
      <nav className="bt-nav" aria-label="Main">
        <a className="app-home" href={href(['projects'])}>
          <Logo />
        </a>
        <div className="app-picker">{picker}</div>
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <a href={href(item.to)} aria-current={item.id === section ? 'page' : undefined}>
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
                {item.count !== undefined && <b>{formatNumber(item.count)}</b>}
              </a>
            </li>
          ))}
        </ul>
        <div className="bt-navfoot app-foot">
          <span title={me.email}>{me.name}</span>
          <div>
            {theme}
            {logOut}
          </div>
        </div>
      </nav>
      <main className="bt-main">
        <div className="app-phonebar">
          <Logo variant="symbol" />
          <div>{picker}</div>
          {theme}
          {logOut}
        </div>
        {props.children}
      </main>
    </div>
  );
}
