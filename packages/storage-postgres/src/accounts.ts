import type { AccountStorage, AuditEntry, Session, User } from 'bugtrail-core';
import type { PostgresDatabase } from './database.js';

const USER = `id, email, name, is_owner AS "isOwner", created_at AS "createdAt",
  password_hash AS "passwordHash", failed_logins AS "failedLogins", locked_until AS "lockedUntil",
  invite_hash AS "inviteHash", invite_expires_at AS "inviteExpiresAt"`;

export function accountStorage(db: PostgresDatabase): AccountStorage {
  const findUser = (column: 'id' | 'email' | 'invite_hash', value: string) =>
    db.first<User>(`SELECT ${USER} FROM bugtrail.users WHERE ${column} = $1`, [value]);

  return {
    async ensureMeta(key, value) {
      await db.run(
        'INSERT INTO bugtrail.meta (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [key, value],
      );
      const stored = await db.first<{ value: string }>(
        'SELECT value FROM bugtrail.meta WHERE key = $1',
        [key],
      );
      return stored?.value ?? value;
    },

    async renameProject(id, name) {
      await db.run('UPDATE bugtrail.projects SET name = $1 WHERE id = $2', [name, id]);
    },

    async createUser(user) {
      await db.run(
        `INSERT INTO bugtrail.users
           (id, email, name, is_owner, created_at, password_hash, invite_hash, invite_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          user.id,
          user.email,
          user.name,
          user.isOwner,
          user.createdAt,
          user.passwordHash,
          user.inviteHash,
          user.inviteExpiresAt,
        ],
      );
    },

    async updateUser(user) {
      await db.run(
        `UPDATE bugtrail.users SET name = $2, is_owner = $3, password_hash = $4,
           failed_logins = $5, locked_until = $6, invite_hash = $7, invite_expires_at = $8
         WHERE id = $1`,
        [
          user.id,
          user.name,
          user.isOwner,
          user.passwordHash,
          user.failedLogins,
          user.lockedUntil,
          user.inviteHash,
          user.inviteExpiresAt,
        ],
      );
    },

    async deleteUser(id) {
      await db.transaction(async (tx) => {
        await tx.run('DELETE FROM bugtrail.sessions WHERE user_id = $1', [id]);
        await tx.run('DELETE FROM bugtrail.project_roles WHERE user_id = $1', [id]);
        await tx.run('DELETE FROM bugtrail.users WHERE id = $1', [id]);
      });
    },

    getUser: (id) => findUser('id', id),
    findUserByEmail: (email) => findUser('email', email),
    findUserByInvite: (inviteHash) => findUser('invite_hash', inviteHash),
    listUsers: () => db.rows<User>(`SELECT ${USER} FROM bugtrail.users ORDER BY email`),

    async countFailedLogin(userId, lockAfter, lockedUntil) {
      await db.run(
        `UPDATE bugtrail.users SET
           locked_until = CASE WHEN failed_logins + 1 >= $2 THEN $3 ELSE locked_until END,
           failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END
         WHERE id = $1`,
        [userId, lockAfter, lockedUntil],
      );
    },

    async setRole(projectId, userId, role) {
      if (role) {
        await db.run(
          `INSERT INTO bugtrail.project_roles (project_id, user_id, role) VALUES ($1, $2, $3)
           ON CONFLICT (project_id, user_id) DO UPDATE SET role = excluded.role`,
          [projectId, userId, role],
        );
        return;
      }
      await db.run('DELETE FROM bugtrail.project_roles WHERE project_id = $1 AND user_id = $2', [
        projectId,
        userId,
      ]);
    },

    listMemberships(filter) {
      const [column, value] =
        'projectId' in filter ? ['project_id', filter.projectId] : ['user_id', filter.userId];
      return db.rows(
        `SELECT project_id AS "projectId", user_id AS "userId", role
         FROM bugtrail.project_roles WHERE ${column} = $1`,
        [value],
      );
    },

    async createSession({ tokenHash, userId, createdAt, expiresAt }) {
      await db.run('DELETE FROM bugtrail.sessions WHERE user_id = $1 AND expires_at <= $2', [
        userId,
        createdAt,
      ]);
      await db.run(
        `INSERT INTO bugtrail.sessions (token_hash, user_id, created_at, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [tokenHash, userId, createdAt, expiresAt],
      );
    },

    findSession: (tokenHash) =>
      db.first<Session>(
        `SELECT token_hash AS "tokenHash", user_id AS "userId", created_at AS "createdAt",
           expires_at AS "expiresAt"
         FROM bugtrail.sessions WHERE token_hash = $1`,
        [tokenHash],
      ),

    async deleteSession(tokenHash) {
      await db.run('DELETE FROM bugtrail.sessions WHERE token_hash = $1', [tokenHash]);
    },

    async deleteSessions(userId) {
      await db.run('DELETE FROM bugtrail.sessions WHERE user_id = $1', [userId]);
    },

    async addAudit({ at, actor, action, projectId, detail }) {
      await db.run(
        `INSERT INTO bugtrail.audit_log (at, actor, action, project_id, detail)
         VALUES ($1, $2, $3, $4, $5)`,
        [at, actor, action, projectId, detail],
      );
    },

    listAudit: (projectId, limit) =>
      db.rows<AuditEntry>(
        `SELECT at, actor, action, project_id AS "projectId", detail FROM bugtrail.audit_log
         WHERE project_id = $1 ORDER BY id DESC LIMIT $2`,
        [projectId, limit],
      ),
  };
}
