import { z } from 'zod';
import { HttpError, json } from './http.js';
import { findIssue } from './read.js';
import { audit, notFound, type Route, readBody, requireRole } from './router.js';
import { BUILT_IN_STATUSES, listStatuses } from './status.js';

const MAX_CUSTOM = 20;

const labelBody = z.object({ label: z.string().trim().min(1).max(18) });
const changeBody = z.object({
  issueIds: z.array(z.string().max(64)).min(1).max(100),
  status: z.string().max(64),
  note: z.string().trim().max(500).optional(),
});

export const statusRoutes: Route[] = [
  [
    'GET',
    'projects/:id/statuses',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'viewer');
      return json({ items: await listStatuses(call.config.storage, id) });
    },
  ],
  [
    'POST',
    'projects/:id/statuses',
    async (call) => {
      const [projectId = ''] = call.params;
      requireRole(call, projectId, 'admin');
      const { storage } = call.config;
      const { label } = await readBody(call.request, labelBody);
      const custom = (await storage.listStatuses(projectId)).filter(
        (status) => !(status.id in BUILT_IN_STATUSES),
      );
      if (custom.length >= MAX_CUSTOM) {
        throw new HttpError(
          409,
          'too_many',
          `A project can have ${MAX_CUSTOM} statuses of its own`,
        );
      }
      const position = Math.max(0, ...custom.map((status) => status.position)) + 1;
      const id = `custom-${crypto.randomUUID().slice(0, 8)}`;
      await storage.saveStatus({
        projectId,
        id,
        label,
        color: ((position - 1) % 4) + 1,
        position,
      });
      await audit(call, 'status.create', projectId, label);
      return json(
        (await listStatuses(storage, projectId)).find((s) => s.id === id),
        201,
      );
    },
  ],
  [
    'PATCH',
    'projects/:id/statuses/:status',
    async (call) => {
      const [projectId = '', id = ''] = call.params;
      requireRole(call, projectId, 'admin');
      const { storage } = call.config;
      const { label } = await readBody(call.request, labelBody);
      const known = (await storage.listStatuses(projectId)).find((status) => status.id === id);
      if (!known && !(id in BUILT_IN_STATUSES)) throw notFound();
      await storage.saveStatus({
        ...(known ?? { projectId, id, color: null, position: 0 }),
        label,
      });
      await audit(call, 'status.rename', projectId, label);
      return json((await listStatuses(storage, projectId)).find((s) => s.id === id));
    },
  ],
  [
    'DELETE',
    'projects/:id/statuses/:status',
    async (call) => {
      const [projectId = '', id = ''] = call.params;
      requireRole(call, projectId, 'admin');
      const { storage } = call.config;
      const known = (await storage.listStatuses(projectId)).find((status) => status.id === id);
      if (!known || id in BUILT_IN_STATUSES) throw notFound();
      if (!(await storage.deleteStatus(projectId, id))) {
        throw new HttpError(409, 'in_use', 'Move its issues to another status first');
      }
      await audit(call, 'status.delete', projectId, known.label);
      return json({});
    },
  ],
  [
    'POST',
    'projects/:id/issues/status',
    async (call) => {
      const [projectId = ''] = call.params;
      requireRole(call, projectId, 'member');
      const { storage } = call.config;
      const { issueIds, note, status } = await readBody(call.request, changeBody);
      const target = (await listStatuses(storage, projectId)).find((s) => s.id === status);
      if (!target?.canBeSet) {
        throw new HttpError(400, 'unknown_status', 'This status does not exist or cannot be set');
      }
      const at = Date.now();
      const changes = [...new Set(issueIds)].map((issueId) => ({
        id: crypto.randomUUID(),
        issueId,
        to: status,
        at,
        by: call.who.label,
        note: note || null,
      }));
      const made = new Set(await storage.changeStatuses(projectId, changes));
      return json({
        changed: changes
          .filter((change) => made.has(change.id))
          .map(({ id, issueId }) => ({ issueId, changeId: id })),
      });
    },
  ],
  [
    'GET',
    'issues/:id/history',
    async (call) => {
      const issue = await findIssue(call);
      const changes = await call.config.storage.listStatusChanges(issue.id);
      return json({
        items: changes.map((change) => ({ ...change, at: new Date(change.at).toISOString() })),
      });
    },
  ],
  [
    'DELETE',
    'issues/:id/history/:change',
    async (call) => {
      const issue = await findIssue(call);
      requireRole(call, issue.projectId, 'member');
      const { storage } = call.config;
      const [latest] = await storage.listStatusChanges(issue.id);
      const statuses = await listStatuses(storage, issue.projectId);
      if (!latest || latest.id !== call.params[1]) {
        throw new HttpError(409, 'not_latest', 'Only the latest status change can be undone');
      }
      if (!statuses.some((status) => status.id === latest.from)) {
        throw new HttpError(409, 'status_deleted', 'The previous status no longer exists');
      }
      if (!(await storage.undoStatusChange(issue.id, latest.id, Date.now()))) {
        throw new HttpError(409, 'not_latest', 'Someone changed the status in the meantime');
      }
      const label = (id: string) => statuses.find((status) => status.id === id)?.label ?? id;
      const detail = `${label(latest.from)} to ${label(latest.to)}, on ${issue.type}`;
      await audit(call, 'status.undo', issue.projectId, detail);
      return json({ status: latest.from });
    },
  ],
];
