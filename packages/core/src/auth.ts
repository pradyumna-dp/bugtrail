import { sha256Hex } from './crypto.js';
import { HttpError } from './http.js';
import type { KeyRecord, KeyType, StorageAdapter } from './storage.js';

type FindKey = StorageAdapter['findKeyByHash'];

export async function authenticate(
  findKey: FindKey,
  key: string | null | undefined,
  type: KeyType,
): Promise<KeyRecord> {
  // One message for every failure, so a caller cannot tell a revoked key from an unknown one.
  const denied = new HttpError(401, 'invalid_key', `A valid ${type} key is required`);
  if (!key) throw denied;
  const record = await findKey(await sha256Hex(key));
  if (!record || record.type !== type || record.revokedAt !== null) throw denied;
  if (record.expiresAt !== null && record.expiresAt <= Date.now()) throw denied;
  return record;
}

const CACHE_MS = 60_000;
/** How long a known key is trusted while the database cannot be asked about it. */
const STALE_MS = 3_600_000;
const RETRY_MS = 10_000;

/**
 * Remembers known keys for a minute, so a flood on one key does not become a flood of database
 * reads. A revoked key can therefore keep working for up to a minute, or an hour while the database
 * is down. Unknown keys are not remembered: an attacker could send endless different ones and fill
 * the memory.
 */
export function cachedKeyLookup(
  storage: StorageAdapter,
  onError: (error: unknown) => void,
): FindKey {
  const cache = new Map<string, { record: KeyRecord; until: number; confirmedAt: number }>();
  return async (hash) => {
    const cached = cache.get(hash);
    if (cached && cached.until > Date.now()) return cached.record;
    let record: KeyRecord | null;
    try {
      record = await storage.findKeyByHash(hash);
    } catch (error) {
      const now = Date.now();
      if (!cached || now - cached.confirmedAt > STALE_MS) throw error;
      onError(error);
      cached.until = now + RETRY_MS;
      return cached.record;
    }
    const now = Date.now();
    if (record) cache.set(hash, { record, until: now + CACHE_MS, confirmedAt: now });
    else cache.delete(hash);
    return record;
  };
}
