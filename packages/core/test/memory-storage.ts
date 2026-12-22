import type { Issue, KeyRecord, Page, Project, StorageAdapter, StoredEvent } from '../src/index.js';

/** Just enough storage for handler tests. Real adapters are covered by bugtrail-testkit. */
export function memoryStorage() {
  const projects: Project[] = [];
  const keys: KeyRecord[] = [];
  const issues = new Map<string, Issue>();
  const events: StoredEvent[] = [];
  const page = <T>(items: T[]): Page<T> => ({ items, next: null });

  const storage: StorageAdapter = {
    checkSchema: async () => {},
    createProject: async (project) => void projects.push(project),
    createKey: async (key) => void keys.push(key),
    findKeyByHash: async (hash) => keys.find((k) => k.hash === hash) ?? null,
    async recordEvent({ issue, event }) {
      if (events.some((e) => e.id === event.id && e.projectId === event.projectId)) {
        return { duplicate: true };
      }
      const release = event.payload.release ?? null;
      const known = issues.get(issue.id);
      issues.set(issue.id, {
        ...issue,
        projectId: event.projectId,
        status: 'open',
        platform: event.payload.platform,
        firstRelease: release,
        lastRelease: release,
        firstSeen: event.occurredAt,
        lastSeen: event.occurredAt,
        eventCount: (known?.eventCount ?? 0) + 1,
      });
      events.push({ ...event, issueId: issue.id });
      return { duplicate: false };
    },
    listProjects: async (ids) => projects.filter((p) => ids.includes(p.id)),
    listIssues: async (id) => page([...issues.values()].filter((i) => i.projectId === id)),
    getIssue: async (id) => issues.get(id) ?? null,
    listEvents: async (id) => page(events.filter((e) => e.issueId === id)),
    getEvent: async (id, ids) =>
      events.find((e) => e.id === id && ids.includes(e.projectId)) ?? null,
  };
  return { storage, keys, events, issues };
}
