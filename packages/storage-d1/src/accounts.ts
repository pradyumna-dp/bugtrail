import type { D1Database } from '@cloudflare/workers-types';
import type { AccountStorage, AuditEntry, Role, User } from 'bugtrail-core';

interface UserRow {
  id: string;
  email: string;
  name: string;
  is_owner: number;
  created_at: number;
  password_hash: string | null;
  failed_logins: number;
  locked_until: number | null;
  invite_hash: string | null;
  invite_expires_at: number | null;
}

const toUser = (row: UserRow): User => ({
  id: row.id,
  email: row.email,
  name: row.name,
  isOwner: row.is_owner === 1,
  createdAt: row.created_at,
  passwordHash: row.password_hash,
  failedLogins: row.failed_logins,
  lockedUntil: row.locked_until,
  inviteHash: row.invite_hash,
  inviteExpiresAt: row.invite_expires_at,
});

export function accountStorage(db: D1Database): AccountStorage {
  async function findUser(column: 'id' | 'email' | 'invite_hash', value: string) {
    const row = await db
      .prepare(`SELECT * FROM bugtrail_users WHERE ${column} = ?`)
      .bind(value)
      .first<UserRow>();
    return row && toUser(row);
  }

  return {
    async ensureMeta(key, value) {
      const [, stored] = await db.batch<{ value: string }>([
        db
          .prepare('INSERT INTO bugtrail_meta (key, value) VALUES (?, ?) ON CONFLICT DO NOTHING')
          .bind(key, value),
        db.prepare('SELECT value FROM bugtrail_meta WHERE key = ?').bind(key),
      ]);
      return stored?.results[0]?.value ?? value;
    },

    async renameProject(id, name) {
      await db.prepare('UPDATE bugtrail_projects SET name = ? WHERE id = ?').bind(name, id).run();
    },

    async createUser(user) {
      await db
        .prepare(
          `INSERT INTO bugtrail_users
             (id, email, name, is_owner, created_at, password_hash, invite_hash, invite_expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          user.id,
          user.email,
          user.name,
          user.isOwner ? 1 : 0,
          user.createdAt,
          user.passwordHash,
          user.inviteHash,
          user.inviteExpiresAt,
        )
        .run();
    },

    async updateUser(user) {
      await db
        .prepare(
          `UPDATE bugtrail_users SET name = ?, is_owner = ?, password_hash = ?, failed_logins = ?,
             locked_until = ?, invite_hash = ?, invite_expires_at = ?
           WHERE id = ?`,
        )
        .bind(
          user.name,
          user.isOwner ? 1 : 0,
          user.passwordHash,
          user.failedLogins,
          user.lockedUntil,
          user.inviteHash,
          user.inviteExpiresAt,
          user.id,
        )
        .run();
    },

    async deleteUser(id) {
      await db.batch([
        db.prepare('DELETE FROM bugtrail_sessions WHERE user_id = ?').bind(id),
        db.prepare('DELETE FROM bugtrail_project_roles WHERE user_id = ?').bind(id),
        db.prepare('DELETE FROM bugtrail_users WHERE id = ?').bind(id),
      ]);
    },

    getUser: (id) => findUser('id', id),
    findUserByEmail: (email) => findUser('email', email),
    findUserByInvite: (inviteHash) => findUser('invite_hash', inviteHash),

    async listUsers() {
      const { results } = await db
        .prepare('SELECT * FROM bugtrail_users ORDER BY email')
        .all<UserRow>();
      return results.map(toUser);
    },

    async countFailedLogin(userId, lockAfter, lockedUntil) {
      await db
        .prepare(
          `UPDATE bugtrail_users SET
             locked_until = CASE WHEN failed_logins + 1 >= ?2 THEN ?3 ELSE locked_until END,
             failed_logins = CASE WHEN failed_logins + 1 >= ?2 THEN 0 ELSE failed_logins + 1 END
           WHERE id = ?1`,
        )
        .bind(userId, lockAfter, lockedUntil)
        .run();
    },

    async setRole(projectId, userId, role) {
      const statement = role
        ? db
            .prepare(
              `INSERT INTO bugtrail_project_roles (project_id, user_id, role) VALUES (?, ?, ?)
               ON CONFLICT (project_id, user_id) DO UPDATE SET role = excluded.role`,
            )
            .bind(projectId, userId, role)
        : db
            .prepare('DELETE FROM bugtrail_project_roles WHERE project_id = ? AND user_id = ?')
            .bind(projectId, userId);
      await statement.run();
    },

    async listMemberships(filter) {
      const [column, value] =
        'projectId' in filter ? ['project_id', filter.projectId] : ['user_id', filter.userId];
      const { results } = await db
        .prepare(`SELECT * FROM bugtrail_project_roles WHERE ${column} = ?`)
        .bind(value)
        .all<{ project_id: string; user_id: string; role: string }>();
      return results.map((row) => ({
        projectId: row.project_id,
        userId: row.user_id,
        role: row.role as Role,
      }));
    },

    async createSession(session) {
      await db.batch([
        db
          .prepare('DELETE FROM bugtrail_sessions WHERE user_id = ? AND expires_at <= ?')
          .bind(session.userId, session.createdAt),
        db
          .prepare(
            `INSERT INTO bugtrail_sessions (token_hash, user_id, created_at, expires_at)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(session.tokenHash, session.userId, session.createdAt, session.expiresAt),
      ]);
    },

    async findSession(tokenHash) {
      const row = await db
        .prepare('SELECT * FROM bugtrail_sessions WHERE token_hash = ?')
        .bind(tokenHash)
        .first<{ token_hash: string; user_id: string; created_at: number; expires_at: number }>();
      return (
        row && {
          tokenHash: row.token_hash,
          userId: row.user_id,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
        }
      );
    },

    async deleteSession(tokenHash) {
      await db.prepare('DELETE FROM bugtrail_sessions WHERE token_hash = ?').bind(tokenHash).run();
    },

    async deleteSessions(userId) {
      await db.prepare('DELETE FROM bugtrail_sessions WHERE user_id = ?').bind(userId).run();
    },

    async addAudit(entry) {
      await db
        .prepare(
          `INSERT INTO bugtrail_audit_log (at, actor, action, project_id, detail)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(entry.at, entry.actor, entry.action, entry.projectId, entry.detail)
        .run();
    },

    async listAudit(projectId, limit) {
      const { results } = await db
        .prepare(
          `SELECT at, actor, action, project_id AS projectId, detail FROM bugtrail_audit_log
           WHERE project_id = ? ORDER BY id DESC LIMIT ?`,
        )
        .bind(projectId, limit)
        .all<AuditEntry>();
      return results;
    },
  };
}
