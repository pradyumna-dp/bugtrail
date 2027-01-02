import type {
  Issue,
  KeyRecord,
  Page,
  Project,
  ProjectLimits,
  StorageAdapter,
  StoredEvent,
  Usage,
} from '../src/index.js';

/** Just enough storage for handler tests; it treats all time as one day. Real adapters are covered by bugtrail-testkit. */
export function memoryStorage() {
  const projects: Project[] = [];
  const keys: KeyRecord[] = [];
  const issues = new Map<string, Issue>();
  const events: StoredEvent[] = [];
  const usage: Usage = { stored: 0, repeated: 0, dropped: 0, sampled: 0 };
  const lost: { day: number; platform: string; count: number }[] = [];
  const limits = new Map<string, ProjectLimits>();
  const page = <T>(items: T[]): Page<T> => ({ items, next: null });

  const parts: Partial<StorageAdapter> = {
    checkSchema: async () => {},
    createProject: async (project) => void projects.push(project),
    createKey: async (key) => void keys.push(key),
    findKeyByHash: async (hash) => keys.find((k) => k.hash === hash) ?? null,
    async recordEvent({ issue, event, maxEventsPerDay }) {
      if (events.some((e) => e.id === event.id && e.projectId === event.projectId)) {
        return { result: 'duplicate', issue: null, isNew: false };
      }
      if (usage.stored >= maxEventsPerDay)
        return { result: 'over_quota', issue: null, isNew: false };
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
        userCount: 0,
      });
      events.push({ ...event, issueId: issue.id });
      usage.stored += 1;
      return { result: 'stored', issue: null, isNew: !known };
    },
    addDropped: async (_project, _day, count) => {
      usage.dropped += count;
    },
    addLost: async (_project, day, platform, count) => void lost.push({ day, platform, count }),
    getUsage: async () => usage,
    addSampled: async (_project, _day, count) => {
      usage.sampled += count;
    },
    getProjectLimits: async (id) =>
      projects.some((p) => p.id === id) ? (limits.get(id) ?? {}) : null,
    setProjectLimits: async (id, own) => void limits.set(id, own),
    listProjectLimits: async () => [...limits].map(([projectId, own]) => ({ projectId, ...own })),
    listUsage: async () => projects.map((project) => ({ ...usage, projectId: project.id })),
    countByStatus: async () => [],
    getIssueTrends: async () => [],
    listIssueFacets: async () => ({ releases: [], environments: [] }),
    findSourceMapParts: async ({ positions }) => positions.map(() => null),
    addFailures: async () => {},
    listAlertChannels: async () => [],
    takeHeldAlerts: async () => [],
    setMeta: async () => {},
    deleteOldCounts: async () => {},
    deleteExpired: async () => ({ events: 0, issues: 0 }),
    listKeys: async () => keys,
    revokeKey: async () => false,
    listProjects: async (ids) => projects.filter((p) => ids === 'all' || ids.includes(p.id)),
    listIssues: async (id) => page([...issues.values()].filter((i) => i.projectId === id)),
    getIssue: async (id) => issues.get(id) ?? null,
    listEvents: async (id) => page(events.filter((e) => e.issueId === id)),
    getEvent: async (id, ids) =>
      events.find((e) => e.id === id && (ids === 'all' || ids.includes(e.projectId))) ?? null,
  };
  // The rest is only used by the API for people, which is tested against a real database.
  const storage = parts as StorageAdapter;
  return { storage, keys, events, issues, usage, lost };
}
