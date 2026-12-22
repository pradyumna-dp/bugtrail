import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import type { Issue, Page, Project } from './api';
import { Avatar, cx, Icon } from './components';
import type { IconName } from './components/icons';
import { type ThemeChoice, useGet, useSettled } from './hooks';
import { href, navigate } from './router';

/** The keys that open it, as this device writes them. */
export const PALETTE_KEYS = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘ K' : 'Ctrl K';

interface Entry {
  id: string;
  group: string;
  label: string;
  note?: string;
  icon: IconName | 'project';
  run: () => void;
}

const FOUND = 6;

/** Goes anywhere from the keyboard: pages, projects, and issues by their text. */
export function CommandPalette(props: {
  project: Project | undefined;
  projects: readonly Project[];
  onTheme: (theme: ThemeChoice) => void;
  onLogOut: () => void;
  onClose: () => void;
}) {
  const { project, projects, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const id = useId();
  const wanted = useSettled(text.trim(), 200);
  const found = useGet<Page<Issue>>(
    project && wanted.length > 1
      ? `projects/${project.id}/issues?${new URLSearchParams({ text: wanted, limit: String(FOUND) })}`
      : null,
  );

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  const go = (path: string[]) => () => navigate(href(path));
  const fixed: Entry[] = [
    ...(project
      ? [
          {
            id: 'issues',
            group: 'Go to',
            label: 'Issues',
            note: project.name,
            icon: 'list' as const,
            run: go(['p', project.id, 'issues']),
          },
          {
            id: 'settings',
            group: 'Go to',
            label: 'Settings',
            note: project.name,
            icon: 'settings' as const,
            run: go(['p', project.id, 'settings']),
          },
        ]
      : []),
    { id: 'all', group: 'Go to', label: 'Projects', icon: 'layout-grid', run: go(['projects']) },
    { id: 'health', group: 'Go to', label: 'Health', icon: 'activity', run: go(['health']) },
    ...projects.map((other) => ({
      id: other.id,
      group: 'Projects',
      label: other.name,
      icon: 'project' as const,
      run: go(['p', other.id, 'issues']),
    })),
    {
      id: 'light',
      group: 'Actions',
      label: 'Light theme',
      icon: 'sun',
      run: () => props.onTheme('light'),
    },
    {
      id: 'dark',
      group: 'Actions',
      label: 'Dark theme',
      icon: 'moon',
      run: () => props.onTheme('dark'),
    },
    { id: 'out', group: 'Actions', label: 'Log out', icon: 'log-out', run: props.onLogOut },
  ];
  const words = text.trim().toLowerCase();
  const entries: Entry[] = [
    ...fixed.filter(({ label }) => label.toLowerCase().includes(words)),
    ...(found.data?.items ?? []).map((issue) => ({
      id: issue.id,
      group: `Issues in ${project?.name}`,
      label: issue.type,
      note: issue.message,
      icon: 'circle-alert' as const,
      run: go(['p', issue.projectId, 'issues', issue.id]),
    })),
  ];
  const current = Math.min(at, entries.length - 1);

  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  function choose(entry: Entry | undefined) {
    if (!entry) return;
    onClose();
    entry.run();
  }
  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && entries.length > 0) {
      event.preventDefault();
      setAt((current + step + entries.length) % entries.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(entries[current]);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="bt-dialog app-palette"
      aria-label="Search and commands"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        // Only the area around the dialog has the dialog itself as its target.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div>
        <div className="app-palettehead">
          <Icon name="search" size={18} />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls={id}
            aria-activedescendant={entries[current] && `${id}-${current}`}
            aria-label="Search issues, or go to a page"
            placeholder="Search issues, or go to a page"
            value={text}
            onKeyDown={onKeyDown}
            onChange={(event) => {
              setText(event.target.value);
              setAt(0);
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="app-palettelist" role="listbox" id={id} aria-label="Results" ref={list}>
          {entries.map((entry, i) => (
            <div key={entry.id} role="presentation">
              {entry.group !== entries[i - 1]?.group && <p aria-hidden="true">{entry.group}</p>}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: the keys work in the text field above. */}
              <div
                role="option"
                id={`${id}-${i}`}
                tabIndex={-1}
                aria-selected={i === current}
                className={cx('app-option', i === current && 'app-option-on')}
                onPointerMove={() => setAt(i)}
                onClick={() => choose(entry)}
              >
                {entry.icon === 'project' ? (
                  <Avatar name={entry.label} id={entry.id} />
                ) : (
                  <Icon name={entry.icon} />
                )}
                <b>{entry.label}</b>
                {entry.note && <span>{entry.note}</span>}
              </div>
            </div>
          ))}
          {entries.length === 0 && (
            <p className="app-nothing">
              {found.loading || wanted !== text.trim() ? 'Searching…' : 'Nothing found'}
            </p>
          )}
        </div>
      </div>
    </dialog>
  );
}
