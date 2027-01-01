import { sha256Hex } from './crypto.js';

/** Who an event happened to: the user ID if there is one, or else the install ID. */
interface Ids {
  userId?: string | undefined;
  installId?: string | undefined;
}

/**
 * A short hash that stands for one person in one project, to count them without keeping their ID for
 * longer than their events. Null when the event does not say who it was.
 */
export async function personOf(projectId: string, { userId, installId }: Ids) {
  if (!userId && !installId) return null;
  const id = userId ? `user\n${userId}` : `install\n${installId}`;
  return (await sha256Hex(`${projectId}\n${id}`)).slice(0, 24);
}
