import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, get } from './api';

export interface Query<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
  /** Changes the data on screen before the server has confirmed it. */
  update: (change: (data: T) => T) => void;
}

/** Loads a path, and again whenever it changes. Null loads nothing. */
export function useGet<T>(path: string | null, options: { everyMs?: number } = {}): Query<T> {
  const { everyMs } = options;
  const [state, setState] = useState<{
    path: string | null;
    data: T | null;
    error: ApiError | null;
  }>({ path: null, data: null, error: null });
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (path === null) return;
    latest.current += 1;
    const request = latest.current;
    const settle = (data: T | null, error: ApiError | null) => {
      // A slow answer must not replace a newer one.
      if (request === latest.current) setState({ path, data, error });
    };
    try {
      settle(await get<T>(path), null);
    } catch (error) {
      settle(null, error instanceof ApiError ? error : new ApiError(0, 'unknown', String(error)));
    }
  }, [path]);

  useEffect(() => {
    void load();
    if (!everyMs) return;
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, everyMs);
    return () => clearInterval(timer);
  }, [load, everyMs]);

  const current = state.path === path;
  const update = useCallback((change: (data: T) => T) => {
    setState((old) => (old.data === null ? old : { ...old, data: change(old.data) }));
  }, []);
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: path !== null && !current,
    reload: load,
    update,
  };
}

/** The text after typing has stopped for a moment. */
export function useSettled(text: string, ms = 250): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), ms);
    return () => clearTimeout(timer);
  }, [text, ms]);
  return settled;
}

/** A choice kept in this browser. */
export function useSaved<T extends string>(key: string, allowed: readonly T[], initial: T) {
  const [value, setValue] = useState<T>(() => {
    const saved = localStorage.getItem(`bugtrail.${key}`) as T | null;
    return saved && allowed.includes(saved) ? saved : initial;
  });
  const save = useCallback(
    (next: T) => {
      localStorage.setItem(`bugtrail.${key}`, next);
      setValue(next);
    },
    [key],
  );
  return [value, save] as const;
}

/** Runs one action at a time, and keeps its error to show. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

export type ThemeChoice = 'system' | 'light' | 'dark';

export function useTheme() {
  const [choice, setChoice] = useSaved<ThemeChoice>('theme', ['system', 'light', 'dark'], 'system');
  useEffect(() => {
    const dark = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const theme = choice === 'system' ? (dark.matches ? 'dark' : 'light') : choice;
      document.documentElement.dataset.theme = theme;
    };
    apply();
    dark.addEventListener('change', apply);
    return () => dark.removeEventListener('change', apply);
  }, [choice]);
  return [choice, setChoice] as const;
}
