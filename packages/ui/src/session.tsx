import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import type { Me, Project } from './api';
import { Toast } from './components';

export interface Session {
  me: Me;
  projects: readonly Project[];
  /** Databases beside the main one, to create a project in. Empty for most installs. */
  databases: readonly string[];
  reloadProjects: () => void;
}

const SessionContext = createContext<Session | null>(null);
export const SessionProvider = SessionContext.Provider;

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs a SessionProvider');
  return session;
}

interface Notice {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
type Notify = (text: string, action?: Notice['action']) => void;

const NotifyContext = createContext<Notify>(() => {});
export const useNotify = () => useContext(NotifyContext);

const NOTICE_MS = 8000;

/** Short messages in a corner, such as "Marked as resolved" with an Undo. */
export function NoticeArea({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const dismiss = useCallback((id: number) => {
    setNotices((all) => all.filter((notice) => notice.id !== id));
  }, []);
  const notify = useCallback<Notify>(
    (text, action) => {
      const id = Date.now() + Math.random();
      setNotices((all) => [...all.slice(-2), { id, text, ...(action && { action }) }]);
      setTimeout(() => dismiss(id), NOTICE_MS);
    },
    [dismiss],
  );
  const list = useMemo(
    () =>
      notices.map(({ id, text, action }) => (
        <Toast
          key={id}
          action={action?.label}
          onAction={() => {
            action?.run();
            dismiss(id);
          }}
          onDismiss={() => dismiss(id)}
        >
          {text}
        </Toast>
      )),
    [notices, dismiss],
  );
  return (
    <NotifyContext.Provider value={notify}>
      {children}
      <div className="app-notices">{list}</div>
    </NotifyContext.Provider>
  );
}
