import { randomToken, sha256Hex } from './crypto.js';
import type { KeyRecord, KeyType, Project, StorageAdapter } from './storage.js';

export async function createProject(
  storage: StorageAdapter,
  input: { name: string },
): Promise<Project> {
  const project = { id: crypto.randomUUID(), name: input.name, createdAt: Date.now() };
  await storage.createProject(project);
  return project;
}

/** True for an exact web origin, such as "https://shop.example.com", with no path or slash. */
export function isOrigin(value: string): boolean {
  return URL.canParse(value) && new URL(value).origin === value;
}

export interface CreateKeyInput {
  type: KeyType;
  name: string;
  projectIds: string[];
  /** Ingest keys only. Exact origins, such as "https://shop.example.com". */
  allowedOrigins?: string[];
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
  if (input.projectIds.length === 0) throw new Error('A key needs at least one project');
  if (input.type === 'ingest' && input.projectIds.length !== 1) {
    throw new Error('An ingest key belongs to exactly one project');
  }
  for (const origin of input.allowedOrigins ?? []) {
    if (!isOrigin(origin)) {
      throw new Error(`"${origin}" is not an origin; use a form like https://shop.example.com`);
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
    allowedOrigins: input.allowedOrigins ?? null,
    createdAt: Date.now(),
    expiresAt: input.expiresAt ?? null,
    revokedAt: null,
  };
  await storage.createKey(record);
  return { key, record };
}
