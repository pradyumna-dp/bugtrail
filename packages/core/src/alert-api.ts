import { z } from 'zod';
import { ALERT_KINDS } from './alert-formats.js';
import { createAlerts, hintOf, newSigningSecret, sealOwner, targetSchema } from './alerts.js';
import { HttpError, json } from './http.js';
import { audit, type Call, notFound, type Route, readBody, requireRole } from './router.js';
import { seal } from './seal.js';
import type { AlertChannel } from './storage.js';

const MAX_CHANNELS = 10;

const channelBody = z.object({
  kind: z.enum(ALERT_KINDS),
  name: z.string().trim().min(1).max(100),
  /** False keeps the text of errors out of the other service. */
  includeMessage: z.boolean(),
  /** What it needs to be reached; see targetSchema. */
  target: z.unknown(),
});

const iso = (time: number | null) => time && new Date(time).toISOString();

/** Never the sealed part, not even to an admin: it can only be replaced. */
const channelView = ({ sealed: _sealed, serviceUrl: _url, ...channel }: AlertChannel) => ({
  ...channel,
  createdAt: iso(channel.createdAt),
  lastAt: iso(channel.lastAt),
});

/** Where this install is reached, for the links in alerts. */
const serviceUrlOf = ({ request, config }: Call) => new URL(request.url).origin + config.basePath;

async function findChannel({ config, params }: Call): Promise<AlertChannel> {
  const [projectId = '', channelId] = params;
  const channels = await config.storage.listAlertChannels(projectId);
  const channel = channels.find(({ id }) => id === channelId);
  if (!channel) throw notFound();
  return channel;
}

export const alertRoutes: Route[] = [
  [
    'GET',
    'projects/:id/alerts',
    async (call) => {
      const [id = ''] = call.params;
      requireRole(call, id, 'admin');
      const { alerts, limits, storage } = call.config;
      const channels = await storage.listAlertChannels(id);
      return json({
        items: channels.map(channelView),
        // Without a key there is no safe way to keep an address or a password.
        canStore: alerts.encryptionSecret !== undefined,
        canEmail: alerts.connect !== undefined,
        maxPerHour: limits.maxAlertsPerHour,
      });
    },
  ],
  [
    'POST',
    'projects/:id/alerts',
    async (call) => {
      const [projectId = ''] = call.params;
      requireRole(call, projectId, 'admin');
      const { alerts, storage } = call.config;
      if (!alerts.encryptionSecret) {
        throw new HttpError(
          409,
          'no_encryption_key',
          'This Bugtrail has no encryption key yet. Run "npx bugtrail secret --remote" to create one.',
        );
      }
      const { kind, name, includeMessage, ...body } = await readBody(call.request, channelBody);
      const parsed = targetSchema(alerts.allowPrivateAddresses)[kind].safeParse(body.target);
      if (!parsed.success) {
        const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
        throw new HttpError(400, 'invalid_body', problems.join('; '));
      }
      if (kind === 'email' && !alerts.connect) {
        throw new HttpError(409, 'no_email', 'Email does not work on this runtime.');
      }
      if (!(await storage.listProjects([projectId]))[0]) throw notFound();
      if ((await storage.listAlertChannels(projectId)).length >= MAX_CHANNELS) {
        throw new HttpError(409, 'too_many', `A project can have ${MAX_CHANNELS} channels`);
      }

      const secret = kind === 'webhook' ? newSigningSecret() : undefined;
      const id = crypto.randomUUID();
      const stored = { ...parsed.data, ...(secret && { secret }) };
      const channel: AlertChannel = {
        id,
        projectId,
        kind,
        name,
        hint: hintOf(kind, stored),
        sealed: await seal(alerts.encryptionSecret, sealOwner({ id, projectId }), stored),
        includeMessage,
        serviceUrl: serviceUrlOf(call),
        createdAt: Date.now(),
        lastAt: null,
        lastError: null,
      };
      await storage.createAlertChannel(channel);
      await audit(call, 'alert.create', projectId, `${kind} "${name}", ${channel.hint}`);
      return json({ ...channelView(channel), signingSecret: secret ?? null }, 201);
    },
  ],
  [
    'POST',
    'projects/:id/alerts/:channel/test',
    async (call) => {
      const [projectId = ''] = call.params;
      requireRole(call, projectId, 'admin');
      const channel = await findChannel(call);
      const [project] = await call.config.storage.listProjects([projectId]);
      if (!project) throw notFound();
      const { id, name } = project;
      return json({ problem: await createAlerts(call.config).test(channel, { id, name }) });
    },
  ],
  [
    'DELETE',
    'projects/:id/alerts/:channel',
    async (call) => {
      const [projectId = ''] = call.params;
      requireRole(call, projectId, 'admin');
      const channel = await findChannel(call);
      await call.config.storage.deleteAlertChannel(projectId, channel.id);
      await audit(call, 'alert.delete', projectId, `${channel.kind} "${channel.name}"`);
      return json({});
    },
  ],
];
