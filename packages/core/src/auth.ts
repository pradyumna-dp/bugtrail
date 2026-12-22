import { sha256Hex } from './crypto.js';
import { HttpError } from './http.js';
import type { KeyRecord, KeyType, StorageAdapter } from './storage.js';

export async function authenticate(
  storage: StorageAdapter,
  key: string | null | undefined,
  type: KeyType,
): Promise<KeyRecord> {
  // One message for every failure, so a caller cannot tell a revoked key from an unknown one.
  const denied = new HttpError(401, 'invalid_key', `A valid ${type} key is required`);
  if (!key) throw denied;
  const record = await storage.findKeyByHash(await sha256Hex(key));
  if (!record || record.type !== type || record.revokedAt !== null) throw denied;
  if (record.expiresAt !== null && record.expiresAt <= Date.now()) throw denied;
  return record;
}
