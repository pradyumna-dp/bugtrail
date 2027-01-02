import { z } from 'zod';
import { ROLES, type User } from './account-storage.js';
import { inviteUser, normalizeEmail, renewInvitation } from './accounts.js';
import { createKey, createProject, isOrigin, isPackageName } from './admin.js';
import type { ResolvedConfig } from './config.js';
import { HttpError, json } from './http.js';
import { personOf } from './people.js';
import {
  audit,
  type Call,
  notFound,
  type Route,
  readBody,
  requireOwner,
  requireRole,
} from './router.js';
import { AGENT_PERMISSIONS, type EventFilter, type ProjectLimits } from './storage.js';

const name = z.string().trim().min(1).max(100);
const role = z.enum(ROLES);

const projectBody = z.object({ name });
/** The database can only be chosen here. */
const newProjectBody = projectBody.extend({ database: z.string().max(30).optional() });
/** Null follows the setting of the whole install. */
const limitsBody = z.object({
  maxEventsPerDay: z.int().positive().max(1_000_000_000).nullable(),
  eventDays: z.int().positive().max(3650).nullable(),
  samplePercent: z.int().min(1).max(100).nullable(),
});
const privacyBody = z.object({ storeUserId: z.boolean(), storeIp: z.boolean() });
const privacyView = ({ storeUserId = true, storeIp = false }: ProjectLimits) => ({
  storeUserId,
  storeIp,
});
const id = z.string().trim().min(1).max(200);
/** Which events to find or delete. Dates alone would pick everyone's. */
const eventsBody = z
  .object({
    userId: id.optional(),
    installId: id.optional(),
    text: z.string().trim().min(3).max(200).optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
  })
  .refine((body) => body.userId ?? body.installId ?? body.text, {
    message: 'give a userId, an installId or a text',
  });

async function readFilter(call: Call): Promise<EventFilter> {
  const { from, to, ...body } = await readBody(call.request, eventsBody);
  return {
    ...(body as EventFilter),
    ...(from && { from: Date.parse(from) }),
    ...(to && { to: Date.parse(to) }),
  };
}

/** Rounds of one request; each takes a few of the queries a Worker may make. */
const ERASE_ROUNDS = 8;
const ERASE_BATCH = 2000;

/** Keeps one request within the queries a Worker may make; a larger project takes several. */
const DELETE_BATCH = 5000;
const DELETE_ROUNDS = 20;

function limitsView({ config }: Call, own: ProjectLimits) {
  return {
    limits: {
      maxEventsPerDay: own.maxEventsPerDay ?? null,
      eventDays: own.eventDays ?? null,
      samplePercent: own.samplePercent ?? null,
    },
    defaults: {
      maxEventsPerDay: config.limits.maxEventsPerDay,
      eventDays: config.retention.eventDays,
      samplePercent: 100,
    },
  };
}
const keyBody = z.object({
  type: z.enum(['ingest', 'read', 'agent']),
  name,
  permissions: z.array(z.enum(AGENT_PERMISSIONS)).optional(),
  allowedOrigins: z
    .array(z.string().refine(isOrigin, 'must be an origin, such as https://shop.example.com'))
    .max(50)
    .optional(),
  allowedApps: z
    .array(z.string().refine(isPackageName, 'must be a package name, such as com.example.shop'))
    .max(50)
    .optional(),
  /** Without it, the key works until it is revoked. */
  expiresAt: z.iso
    .datetime()
    .refine((time) => isLater(time), 'must be in the future')
    .nullish(),
});
const isLater = (time: string) => Date.parse(time) > Date.now();
const memberBody = z.object({ email: z.email().max(200), role });
const roleBody = z.object({ role });

const personView = (user: User) => ({
  id: user.id,
  email: user.email,
  name: user.name,
  isOwner: user.isOwner,
  isPending: user.passwordHash === null,
});

/** Before anything is created: the name has to be one of the settings. */
export function requireDatabase({ databases }: ResolvedConfig, name: string): void {
  if (databases.some((database) => database.name === name)) return;
  throw new HttpError(400, 'unknown_database', `There is no database "${name}" in the settings`);
}

async function getUser({ config }: Call, id: string): Promise<User> {
  const user = await config.storage.getUser(id);
  if (!user) throw notFound();
  return user;
}

export const settingsRoutes: Route[] = [
  [
    'POST',
    'projects',
    async (call) => {
      requireOwner(call);
      const body = await readBody(call.request, newProjectBody);
      if (body.database !== undefined) requireDatabase(call.config, body.database);
      const project = await createProject(call.config.storage, body);
      await audit(call, 'project.create', project.id, project.name);
      return json(project, 201);
    },
  ],
  [
    'PATCH',
    'projects/:id',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const body = await readBody(call.request, projectBody);
      await call.config.storage.renameProject(id, body.name);
      await audit(call, 'project.rename', id, body.name);
      return json({ id, name: body.name });
    },
  ],
  [
    'GET',
    'projects/:id/limits',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const own = await call.config.storage.getProjectLimits(id);
      if (!own) throw notFound();
      return json(limitsView(call, own));
    },
  ],
  [
    'PUT',
    'projects/:id/limits',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const body = await readBody(call.request, limitsBody);
      const own = Object.fromEntries(
        Object.entries(body).filter(([, value]) => value !== null),
      ) as ProjectLimits;
      const { storage } = call.config;
      const before = await storage.getProjectLimits(id);
      if (!before) throw notFound();
      const { storeUserId, storeIp } = before;
      await storage.setProjectLimits(id, {
        ...own,
        ...(storeUserId !== undefined && { storeUserId }),
        ...(storeIp !== undefined && { storeIp }),
      });
      const detail = Object.entries(own).map(([setting, value]) => `${setting} ${value}`);
      await audit(call, 'project.limits', id, detail.join(', ') || 'back to the defaults');
      return json(limitsView(call, own));
    },
  ],
  [
    'GET',
    'projects/:id/privacy',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const own = await call.config.storage.getProjectLimits(id);
      if (!own) throw notFound();
      return json(privacyView(own));
    },
  ],
  [
    'PUT',
    'projects/:id/privacy',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const body = await readBody(call.request, privacyBody);
      const { storage } = call.config;
      const own = await storage.getProjectLimits(id);
      if (!own) throw notFound();
      await storage.setProjectLimits(id, { ...own, ...body });
      const detail = `user IDs ${body.storeUserId ? 'on' : 'off'}, IP addresses ${body.storeIp ? 'on' : 'off'}`;
      await audit(call, 'project.privacy', id, detail);
      return json(body);
    },
  ],
  [
    'DELETE',
    'projects/:id',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const body = await readBody(call.request, projectBody);
      const { storage } = call.config;
      const [project] = await storage.listProjects([id]);
      if (!project) throw notFound();
      if (body.name !== project.name) {
        throw new HttpError(400, 'wrong_name', 'Type the name of the project to delete it');
      }
      // Recorded first, because the person's role in the project goes with it.
      await audit(call, 'project.delete', id, project.name);
      for (let round = 0; round < DELETE_ROUNDS; round++) {
        if (await storage.deleteProject(id, DELETE_BATCH)) return json({ done: true });
      }
      return json({ done: false });
    },
  ],
  [
    'POST',
    'projects/:id/data/search',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      return json(await call.config.storage.countEvents(id, await readFilter(call)));
    },
  ],
  [
    'POST',
    'projects/:id/data/delete',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const filter = await readFilter(call);
      const total = { events: 0, issues: 0, done: false };
      for (let round = 0; round < ERASE_ROUNDS && !total.done; round++) {
        const deleted = await call.config.storage.deleteEvents(id, filter, ERASE_BATCH);
        total.events += deleted.events;
        total.issues += deleted.issues;
        total.done = deleted.done;
      }
      const person = await personOf(id, filter);
      // With dates, the person may have events that stay.
      if (person && total.done && filter.from === undefined && filter.to === undefined) {
        await call.config.storage.forgetPerson(id, person);
      }
      if (total.events > 0) {
        // Never the ID or the text itself: that is what was asked to be forgotten.
        const by = filter.userId ? 'user ID' : filter.installId ? 'install ID' : 'text';
        const detail = `${total.events} events found by ${by}, and ${total.issues} issues`;
        await audit(call, 'data.delete', id, detail);
      }
      return json(total);
    },
  ],
  [
    'GET',
    'projects/:id/keys',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const keys = await call.config.storage.listKeys();
      // An owner also sees the keys that cover no project, which no other page would show.
      const own = keys.filter(
        ({ projectIds }) =>
          projectIds.includes(id) || (projectIds.length === 0 && call.who.isOwner),
      );
      return json({ items: own.map(({ hash: _hash, ...key }) => key) });
    },
  ],
  [
    'POST',
    'projects/:id/keys',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const { allowedOrigins, allowedApps, permissions, expiresAt, ...body } = await readBody(
        call.request,
        keyBody,
      );
      // Setting up creates projects, which only an owner may do.
      if (body.type === 'agent' && permissions?.includes('setup')) requireOwner(call);
      const { key, record } = await createKey(call.config.storage, {
        ...body,
        projectIds: [id],
        ...(body.type === 'ingest' && allowedOrigins?.length && { allowedOrigins }),
        ...(body.type === 'ingest' && allowedApps?.length && { allowedApps }),
        ...(body.type === 'agent' && permissions && { permissions }),
        ...(expiresAt && { expiresAt: Date.parse(expiresAt) }),
      });
      const until = expiresAt ? `, until ${expiresAt.slice(0, 10)}` : '';
      await audit(call, 'key.create', id, `${record.type} key "${record.name}"${until}`);
      const { hash: _hash, ...view } = record;
      return json({ ...view, key }, 201);
    },
  ],
  [
    'POST',
    'projects/:id/keys/:key/revoke',
    async (call) => {
      const [id = '', keyId] = call.params;
      requireRole(call, id, 'admin');
      const { storage } = call.config;
      const key = (await storage.listKeys()).find((k) => k.id === keyId);
      const isOrphan = key?.projectIds.length === 0 && call.who.isOwner;
      if (!key || !(key.projectIds.includes(id) || isOrphan)) throw notFound();
      // A key that also covers other projects is not this admin's alone to take away.
      for (const projectId of key.projectIds) requireRole(call, projectId, 'admin');
      if (await storage.revokeKey(key.id, Date.now())) {
        await audit(call, 'key.revoke', id, `${key.type} key "${key.name}"`);
      }
      return json({});
    },
  ],
  [
    'GET',
    'projects/:id/members',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const { storage } = call.config;
      const users = await storage.listUsers();
      const roles = new Map(
        (await storage.listMemberships({ projectId: id })).map((m) => [m.userId, m.role]),
      );
      const members = users
        .filter((user) => user.isOwner || roles.has(user.id))
        .map((user) => ({ ...personView(user), role: roles.get(user.id) ?? 'admin' }));
      return json({ items: members });
    },
  ],
  [
    'POST',
    'projects/:id/members',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const { storage } = call.config;
      const body = await readBody(call.request, memberBody);
      const known = await storage.findUserByEmail(normalizeEmail(body.email));
      // Someone who has not chosen a password yet needs a link; anyone else just gets access.
      const invitation = !known
        ? await inviteUser(storage, body)
        : known.passwordHash === null
          ? await renewInvitation(storage, known)
          : null;
      const user = invitation?.user ?? known;
      if (!user) throw notFound();
      await storage.setRole(id, user.id, body.role);
      await audit(call, 'member.add', id, `${user.email} as ${body.role}`);
      const view = { ...personView(user), role: body.role };
      return json({ ...view, inviteToken: invitation?.token ?? null }, 201);
    },
  ],
  [
    'PUT',
    'projects/:id/members/:user',
    async (call) => {
      const [id = '', userId = ''] = call.params;
      requireRole(call, id, 'admin');
      const body = await readBody(call.request, roleBody);
      const user = await getUser(call, userId);
      const { storage } = call.config;
      const members = await storage.listMemberships({ projectId: id });
      if (!members.some((member) => member.userId === user.id)) throw notFound();
      await storage.setRole(id, user.id, body.role);
      await audit(call, 'member.role', id, `${user.email} is now ${body.role}`);
      return json({});
    },
  ],
  [
    'DELETE',
    'projects/:id/members/:user',
    async (call) => {
      const [id = '', userId = ''] = call.params;
      requireRole(call, id, 'admin');
      const user = await getUser(call, userId);
      await call.config.storage.setRole(id, user.id, null);
      await audit(call, 'member.remove', id, user.email);
      return json({});
    },
  ],
  [
    'GET',
    'projects/:id/audit',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const entries = await call.config.storage.listAudit(id, 100);
      return json({
        items: entries.map((entry) => ({ ...entry, at: new Date(entry.at).toISOString() })),
      });
    },
  ],
  [
    'GET',
    'users',
    async (call) => {
      requireOwner(call);
      return json({ items: (await call.config.storage.listUsers()).map(personView) });
    },
  ],
  [
    'POST',
    'users/:id/reset',
    async (call) => {
      requireOwner(call);
      const user = await getUser(call, call.params[0] ?? '');
      const { token } = await renewInvitation(call.config.storage, user);
      await audit(call, 'user.reset', null, user.email);
      return json({ inviteToken: token });
    },
  ],
  [
    'DELETE',
    'users/:id',
    async (call) => {
      requireOwner(call);
      const user = await getUser(call, call.params[0] ?? '');
      if (user.id === call.who.user?.id) {
        throw new HttpError(409, 'own_account', 'You cannot delete your own account');
      }
      await call.config.storage.deleteUser(user.id);
      await audit(call, 'user.delete', null, user.email);
      return json({});
    },
  ],
];
