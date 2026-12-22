import { type ReactNode, useEffect, useState } from 'react';
import { Avatar, cx, formatNumber, Icon, IconButton, Logo, Menu, MenuItem } from './components';
import type { IconName } from './components/icons';
import type { ThemeChoice } from './hooks';
import { CommandPalette, PALETTE_KEYS } from './palette';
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

const THEMES: { value: ThemeChoice; label: string; icon: IconName }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'system', label: 'Same as device', icon: 'monitor' },
];

export function Shell(props: ShellProps) {
  const { me, projects } = useSession();
  const { section } = props;
  const project = projects.find((p) => p.id === props.projectId);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearching((open) => !open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const item = (id: Section, label: string, icon: IconName, to: string[], count?: number) => (
    <li>
      <a href={href(to)} aria-current={id === section ? 'page' : undefined}>
        <Icon name={icon} size={17} />
        <span>{label}</span>
        {count !== undefined && <b>{formatNumber(count)}</b>}
      </a>
    </li>
  );

  const picker = projects.length > 0 && (
    <Menu
      label={`Project: ${project?.name ?? 'none chosen'}`}
      className="app-switch"
      trigger={
        <>
          {project && <Avatar name={project.name} id={project.id} />}
          <span>{project?.name ?? 'Choose a project'}</span>
          <Icon name="chevrons-up-down" size={14} />
        </>
      }
    >
      {projects.map((other) => (
        <MenuItem
          key={other.id}
          checked={other.id === project?.id}
          icon={<Avatar name={other.name} id={other.id} />}
          onSelect={() => navigate(href(['p', other.id, 'issues']))}
        >
          {other.name}
        </MenuItem>
      ))}
    </Menu>
  );

  const account = (place: 'foot' | 'top') => (
    <Menu
      label={`Account of ${me.name}`}
      up={place === 'foot'}
      align={place === 'top' ? 'right' : 'left'}
      className={cx('app-switch', place === 'top' && 'app-switch-icon')}
      trigger={
        <>
          <Avatar name={me.name} id={me.id} round />
          {place === 'foot' && (
            <>
              <span>
                {me.name}
                <small>{me.email}</small>
              </span>
              <Icon name="chevrons-up-down" size={14} />
            </>
          )}
        </>
      }
    >
      {THEMES.map(({ value, label, icon }) => (
        <MenuItem
          key={value}
          checked={value === props.theme}
          icon={<Icon name={icon} />}
          onSelect={() => props.onTheme(value)}
        >
          {label}
        </MenuItem>
      ))}
      <hr />
      <MenuItem icon={<Icon name="log-out" />} onSelect={props.onLogOut}>
        Log out
      </MenuItem>
    </Menu>
  );

  return (
    <div className="app-shell">
      <div className="app-topbar">
        <Logo variant="symbol" />
        {picker}
        <IconButton icon="search" label="Search" onClick={() => setSearching(true)} />
        {account('top')}
      </div>
      <nav className="app-nav" aria-label="Main">
        <a className="app-home" href={href(['projects'])}>
          <Logo size={22} />
        </a>
        {picker}
        <button type="button" className="app-search" onClick={() => setSearching(true)}>
          <Icon name="search" />
          <span>Search</span>
          <kbd>{PALETTE_KEYS}</kbd>
        </button>
        <ul>
          {project && (
            <>
              {item('issues', 'Issues', 'list', ['p', project.id, 'issues'], project.activeIssues)}
              {item('settings', 'Settings', 'settings', ['p', project.id, 'settings'])}
              <li className="app-navgap" aria-hidden="true">
                All projects
              </li>
            </>
          )}
          {item('projects', 'Projects', 'layout-grid', ['projects'])}
          {item('health', 'Health', 'activity', ['health'])}
        </ul>
        <div className="app-foot">{account('foot')}</div>
      </nav>
      <main className="app-main">
        <div className="app-page">{props.children}</div>
      </main>
      {searching && (
        <CommandPalette
          project={project}
          projects={projects}
          onTheme={props.onTheme}
          onLogOut={props.onLogOut}
          onClose={() => setSearching(false)}
        />
      )}
    </div>
  );
}
