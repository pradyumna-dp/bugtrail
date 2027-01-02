import { randomToken, sha256Hex } from './crypto.js';
import type { AgentPermission, KeyRecord, KeyType, Project, StorageAdapter } from './storage.js';

export async function createProject(
  storage: StorageAdapter,
  input: { name: string; database?: string | undefined },
): Promise<Project> {
  const project: Project = {
    id: crypto.randomUUID(),
    name: input.name,
    createdAt: Date.now(),
    ...(input.database && { database: input.database }),
  };
  await storage.createProject(project);
  return project;
}

/** True for an exact web origin, such as "https://shop.example.com", with no path or slash. */
export function isOrigin(value: string): boolean {
  return URL.canParse(value) && new URL(value).origin === value;
}

/** True for an Android package name, such as "com.example.shop". */
export function isPackageName(value: string): boolean {
  return /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(value) && value.length <= 200;
}

export interface CreateKeyInput {
  type: KeyType;
  name: string;
  projectIds: string[];
  /** Ingest keys only. Exact origins, such as "https://shop.example.com". */
  allowedOrigins?: string[];
  /** Ingest keys only. Android package names, such as "com.example.shop". */
  allowedApps?: string[];
  /** Agent keys only. Reading is always included; without this, triage is too. */
  permissions?: AgentPermission[];
  expiresAt?: number;
}

export interface CreatedKey {
  /** The full key. A read key cannot be read again later. */
  key: string;
  record: KeyRecord;
}

export async function createKey(
  storage: StorageAdapter,
  input: CreateKeyInput,
): Promise<CreatedKey> {
  const permissions: AgentPermission[] | null =
    input.type === 'agent'
      ? [...new Set<AgentPermission>(['read', ...(input.permissions ?? ['triage'])])]
      : null;
  // An agent that may set up projects can start before there are any.
  if (input.projectIds.length === 0 && !permissions?.includes('setup')) {
    throw new Error('A key needs at least one project');
  }
  if (input.type === 'ingest' && input.projectIds.length !== 1) {
    throw new Error('An ingest key belongs to exactly one project');
  }
  for (const origin of input.allowedOrigins ?? []) {
    if (!isOrigin(origin)) {
      throw new Error(`"${origin}" is not an origin; use a form like https://shop.example.com`);
    }
  }

  for (const app of input.allowedApps ?? []) {
    if (!isPackageName(app)) {
      throw new Error(`"${app}" is not a package name; use a form like com.example.shop`);
    }
  }

  // Keys are long and random, so a plain hash is enough; slow password hashing is not needed.
  const key = `bt_${input.type}_${randomToken()}`;
  const record: KeyRecord = {
    id: crypto.randomUUID(),
    type: input.type,
    name: input.name,
    hash: await sha256Hex(key),
    publicKey: input.type === 'ingest' ? key : null,
    projectIds: input.projectIds,
    permissions,
    allowedOrigins: input.allowedOrigins ?? null,
    allowedApps: input.allowedApps ?? null,
    createdAt: Date.now(),
    expiresAt: input.expiresAt ?? null,
    revokedAt: null,
  };
  await storage.createKey(record);
  return { key, record };
}
