import type { StorageAdapter } from './storage.js';

/** The statuses every project has. Teams can rename them and add their own. */
export const BUILT_IN_STATUSES = {
  open: 'Open',
  progress: 'In progress',
  resolved: 'Resolved',
  ignored: 'Ignored',
  regressed: 'Regressed',
} as const;

export interface CustomStatus {
  projectId: string;
  id: string;
  label: string;
  /** One of the four spare colours, 1 to 4. Null for a renamed built-in status. */
  color: number | null;
  position: number;
}

export interface StatusView {
  id: string;
  label: string;
  isBuiltIn: boolean;
  /** The name of its colour and icon in the design system. */
  style: string;
  /** False for Regressed, which only Bugtrail sets. */
  canBeSet: boolean;
}

export async function listStatuses(
  storage: StorageAdapter,
  projectId: string,
): Promise<StatusView[]> {
  const rows = await storage.listStatuses(projectId);
  const labels = new Map(rows.map((row) => [row.id, row.label]));
  return [
    ...Object.entries(BUILT_IN_STATUSES).map(([id, label]) => ({
      id,
      label: labels.get(id) ?? label,
      isBuiltIn: true,
      style: id,
      canBeSet: id !== 'regressed',
    })),
    ...rows
      .filter((row) => !(row.id in BUILT_IN_STATUSES))
      .map((row) => ({
        id: row.id,
        label: row.label,
        isBuiltIn: false,
        style: `spare-${row.color ?? 1}`,
        canBeSet: true,
      })),
  ];
}

export interface StatusChange {
  id: string;
  issueId: string;
  from: string;
  to: string;
  at: number;
  /** Null when Bugtrail made the change itself. */
  by: string | null;
  note: string | null;
}

/** What recording an event says about the issue it belongs to. */
export interface IssueState {
  status: string;
  resolvedAt: number | null;
  resolvedRelease: string | null;
  /** When this issue was first seen in the event's release. Null for an event without one. */
  releaseFirstSeen: number | null;
}

/** Compares versions such as "2.10.1" and "v2.9". Returns null when either is not a version. */
export function compareVersions(a: string, b: string): number | null {
  const parse = (text: string) =>
    /^v?(\d{1,9}(?:\.\d{1,9})+)(?![\w.])/i.exec(text)?.[1]?.split('.').map(Number);
  const [left, right] = [parse(a), parse(b)];
  if (!left || !right) return null;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * Tells whether an event shows that a resolved issue is back. People keep running the old release
 * for a while after a fix, so only an event from a release where the issue was not known counts.
 */
export function isRegression(
  issue: IssueState,
  event: { occurredAt: number; release: string | null },
): boolean {
  if (issue.status !== 'resolved' || issue.resolvedAt === null) return false;
  if (event.occurredAt <= issue.resolvedAt) return false;
  // Without release names there is nothing to compare, so any later event counts.
  if (event.release === null || issue.resolvedRelease === null) return true;
  if (issue.releaseFirstSeen !== null && issue.releaseFirstSeen <= issue.resolvedAt) return false;
  const order = compareVersions(event.release, issue.resolvedRelease);
  return order === null ? event.release !== issue.resolvedRelease : order > 0;
}
