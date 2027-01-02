import type { AccountStorage, AuditEntry, Session, User } from 'bugtrail-core';
import type { MysqlDatabase } from './database.js';

type Row = Omit<User, 'isOwner'> & { isOwner: number };
const toUser = (row: Row): User => ({ ...row, isOwner: row.isOwner === 1 });
const USER = `id, email, name, is_owner AS isOwner, created_at AS createdAt,
  password_hash AS passwordHash, failed_logins AS failedLogins, locked_until AS lockedUntil,
  invite_hash AS inviteHash, invite_expires_at AS inviteExpiresAt`;

export function accountStorage(db: MysqlDatabase): AccountStorage {
  async function findUser(column: 'id' | 'email' | 'invite_hash', value: string) {
    const row = await db.first<Row>(`SELECT ${USER} FROM bugtrail_users WHERE ${column} = ?`, [
      value,
    ]);
    return row && toUser(row);
  }

  return {
    async ensureMeta(key, value) {
      await db.run(
        'INSERT INTO bugtrail_meta (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = value',
        [key, value],
      );
      const stored = await db.first<{ value: string }>(
        'SELECT value FROM bugtrail_meta WHERE `key` = ?',
        [key],
      );
      return stored?.value ?? value;
    },

    async renameProject(id, name) {
      await db.run('UPDATE bugtrail_projects SET name = ? WHERE id = ?', [name, id]);
    },

    async createUser(user) {
      await db.run(
        `INSERT INTO bugtrail_users
           (id, email, name, is_owner, created_at, password_hash, invite_hash, invite_expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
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
        `UPDATE bugtrail_users SET name = ?, is_owner = ?, password_hash = ?,
           failed_logins = ?, locked_until = ?, invite_hash = ?, invite_expires_at = ?
         WHERE id = ?`,
        [
          user.name,
          user.isOwner,
          user.passwordHash,
          user.failedLogins,
          user.lockedUntil,
          user.inviteHash,
          user.inviteExpiresAt,
          user.id,
        ],
      );
    },

    async deleteUser(id) {
      await db.transaction(async (tx) => {
        await tx.run('DELETE FROM bugtrail_sessions WHERE user_id = ?', [id]);
        await tx.run('DELETE FROM bugtrail_project_roles WHERE user_id = ?', [id]);
        await tx.run('DELETE FROM bugtrail_users WHERE id = ?', [id]);
      });
    },

    getUser: (id) => findUser('id', id),
    findUserByEmail: (email) => findUser('email', email),
    findUserByInvite: (inviteHash) => findUser('invite_hash', inviteHash),
    async listUsers() {
      return (await db.rows<Row>(`SELECT ${USER} FROM bugtrail_users ORDER BY email`)).map(toUser);
    },

    async countFailedLogin(userId, lockAfter, lockedUntil) {
      await db.run(
        // From left to right: a column has its new value after it was set.
        `UPDATE bugtrail_users SET
           locked_until = CASE WHEN failed_logins + 1 >= ? THEN ? ELSE locked_until END,
           failed_logins = CASE WHEN failed_logins + 1 >= ? THEN 0 ELSE failed_logins + 1 END
         WHERE id = ?`,
        [lockAfter, lockedUntil, lockAfter, userId],
      );
    },

    async setRole(projectId, userId, role) {
      if (role) {
        await db.run(
          `INSERT INTO bugtrail_project_roles (project_id, user_id, role) VALUES (?, ?, ?) AS new
           ON DUPLICATE KEY UPDATE role = new.role`,
          [projectId, userId, role],
        );
        return;
      }
      await db.run('DELETE FROM bugtrail_project_roles WHERE project_id = ? AND user_id = ?', [
        projectId,
        userId,
      ]);
    },

    listMemberships(filter) {
      const [column, value] =
        'projectId' in filter ? ['project_id', filter.projectId] : ['user_id', filter.userId];
      return db.rows(
        `SELECT project_id AS projectId, user_id AS userId, role
         FROM bugtrail_project_roles WHERE ${column} = ?`,
        [value],
      );
    },

    async createSession({ tokenHash, userId, createdAt, expiresAt }) {
      await db.run('DELETE FROM bugtrail_sessions WHERE user_id = ? AND expires_at <= ?', [
        userId,
        createdAt,
      ]);
      await db.run(
        `INSERT INTO bugtrail_sessions (token_hash, user_id, created_at, expires_at)
         VALUES (?, ?, ?, ?)`,
        [tokenHash, userId, createdAt, expiresAt],
      );
    },

    findSession: (tokenHash) =>
      db.first<Session>(
        `SELECT token_hash AS tokenHash, user_id AS userId, created_at AS createdAt,
           expires_at AS expiresAt
         FROM bugtrail_sessions WHERE token_hash = ?`,
        [tokenHash],
      ),

    async deleteSession(tokenHash) {
      await db.run('DELETE FROM bugtrail_sessions WHERE token_hash = ?', [tokenHash]);
    },

    async deleteSessions(userId) {
      await db.run('DELETE FROM bugtrail_sessions WHERE user_id = ?', [userId]);
    },

    async addAudit({ at, actor, action, projectId, detail }) {
      await db.run(
        `INSERT INTO bugtrail_audit_log (at, actor, action, project_id, detail)
         VALUES (?, ?, ?, ?, ?)`,
        [at, actor, action, projectId, detail],
      );
    },

    listAudit: (projectId, limit) =>
      db.rows<AuditEntry>(
        `SELECT at, actor, action, project_id AS projectId, detail FROM bugtrail_audit_log
         WHERE project_id = ? ORDER BY id DESC LIMIT ?`,
        [projectId, limit],
      ),
  };
}
