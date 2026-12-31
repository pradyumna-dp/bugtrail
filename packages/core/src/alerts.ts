import { z } from 'zod';
import {
  type Alert,
  type AlertKind,
  emailOf,
  exampleIssue,
  ntfyRequest,
  webhookBody,
} from './alert-formats.js';
import type { ResolvedConfig } from './config.js';
import { fromBase64, toBase64, unseal } from './seal.js';
import { MAIL_PORTS, MailError, sendMail } from './smtp.js';
import type { AlertChannel, Issue } from './storage.js';

const HOUR_MS = 3_600_000;
const TIMEOUT_MS = 10_000;
const RETRY_MS = 1000;

/** Enough for a few people. For a team, a mailing list is easier to keep up to date. */
const MAX_RECIPIENTS = 5;

const mailbox = z.email().max(200);

/** What each kind of channel needs to be reached. All of it is stored encrypted. */
export function targetSchema(allowPrivateAddresses: boolean) {
  const url = z
    .string()
    .trim()
    .max(2000)
    .refine((value) => allowPrivateAddresses || isPublicAddress(value), {
      message: 'must be an address on the internet that starts with https://',
    });
  const chat = z.object({ url });
  return {
    slack: chat,
    discord: chat,
    teams: chat,
    ntfy: z.object({
      url: url.refine((value) => /[^/]/.test(new URL(value).pathname), {
        message: 'must end with a topic, such as https://ntfy.sh/my-topic',
      }),
      token: z.string().trim().max(500).optional(),
    }),
    webhook: chat,
    email: z.object({
      host: z
        .string()
        .trim()
        .max(200)
        .refine((host) => allowPrivateAddresses || isPublicAddress(`https://${host}`), {
          message: 'must be the name of a mail server, such as smtp.gmail.com',
        }),
      port: z.int().refine((port) => MAIL_PORTS.includes(port), {
        message: `must be one of ${MAIL_PORTS.join(', ')}`,
      }),
      username: z.string().trim().min(1).max(300),
      password: z.string().min(1).max(1000),
      from: mailbox,
      to: z
        .array(mailbox)
        .min(1)
        .max(MAX_RECIPIENTS, `can have at most ${MAX_RECIPIENTS} addresses`),
    }),
  } satisfies Record<AlertKind, z.ZodType>;
}

type Targets = { [K in AlertKind]: z.output<ReturnType<typeof targetSchema>[K]> };
/** `secret` signs the requests of a general webhook. */
type StoredTarget = Partial<Targets['email'] & Targets['ntfy']> & { secret?: string };

/**
 * Keeps an admin of one project from reaching what only this server can. Names that lead to a private
 * address are not caught here, so a runtime inside a private network has to block those itself.
 */
export function isPublicAddress(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname, username, password } = new URL(value);
  if (protocol !== 'https:' || username || password) return false;
  if (/^[\d.]+$/.test(hostname) || hostname.startsWith('[')) return false;
  return hostname.includes('.') && !/\.(?:local|internal|localhost|home\.arpa)\.?$/.test(hostname);
}

/** What about a channel people may see. The rest stays encrypted. */
export function hintOf(kind: AlertKind, target: StoredTarget): string {
  if (kind === 'email') return `${target.to?.join(', ')} through ${target.host}`;
  return new URL(target.url ?? '').hostname;
}

export const sealOwner = ({ id, projectId }: Pick<AlertChannel, 'id' | 'projectId'>) =>
  `alert\n${projectId}\n${id}`;

/** A problem in words for the person who set the channel up, without any of its secrets. */
class DeliveryError extends Error {
  constructor(
    message: string,
    readonly canRetry: boolean,
  ) {
    super(message);
  }
}

export type AlertRequest = Pick<Alert, 'type'> & {
  projectId: string;
  issue: NonNullable<Alert['issue']>;
};

export function createAlerts(config: ResolvedConfig) {
  const { alerts, limits, onError, storage } = config;

  async function deliver(channel: AlertChannel, alert: Alert): Promise<void> {
    if (!alerts.encryptionSecret) {
      throw new DeliveryError(
        'Bugtrail has no encryption key any more. See the alerts guide.',
        false,
      );
    }
    let target: StoredTarget;
    try {
      target = (await unseal(
        alerts.encryptionSecret,
        sealOwner(channel),
        channel.sealed,
      )) as StoredTarget;
    } catch {
      throw new DeliveryError(
        'The encryption key of Bugtrail has changed. Delete this channel and add it again.',
        false,
      );
    }
    const { issue } = alert;
    const { message: _message, ...withoutMessage } = issue ?? {};
    const told: Alert =
      issue && !channel.includeMessage
        ? { ...alert, issue: withoutMessage as NonNullable<Alert['issue']> }
        : alert;

    if (channel.kind === 'email') {
      if (!alerts.connect) throw new DeliveryError('Email does not work on this runtime.', false);
      const { host = '', port = 0, username = '', password = '', from = '', to = [] } = target;
      const settings = `${channel.serviceUrl}/#/p/${channel.projectId}/settings/alerts`;
      const refused = await sendMail(
        alerts.connect,
        { host, port, username, password },
        { from, to, ...emailOf(told, channel.name, settings) },
      );
      if (refused.length > 0) {
        throw new DeliveryError(`Sent, but the mail server refused ${refused.join(', ')}.`, false);
      }
      return;
    }
    if (channel.kind === 'ntfy') {
      const { url, body } = ntfyRequest(target.url ?? '', told);
      return post(url, JSON.stringify(body), {
        ...(target.token && { authorization: `Bearer ${target.token}` }),
      });
    }
    const body = JSON.stringify(webhookBody(channel.kind, told));
    const headers = target.secret ? await signatureHeaders(target.secret, body) : {};
    return post(target.url ?? '', body, headers);
  }

  /** Tries twice, keeps the outcome with the channel, and returns the problem, if any. */
  async function send(channel: AlertChannel, alert: Alert): Promise<string | null> {
    let problem: string | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await deliver(channel, alert);
        problem = null;
        break;
      } catch (error) {
        const isKnown = error instanceof DeliveryError || error instanceof MailError;
        problem = isKnown ? error.message : 'Something went wrong; see the server log.';
        if (!isKnown) onError(error);
        // A mail server that was slow may still have sent it, so email is not tried again.
        if (!(error instanceof DeliveryError && error.canRetry)) break;
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    }
    await storage.noteAlertResult(channel.id, Date.now(), problem).catch(onError);
    return problem;
  }

  async function sendToAll(channels: AlertChannel[], alert: Omit<Alert, 'project' | 'url'>) {
    const projectId = channels[0]?.projectId ?? '';
    const [project] = await storage.listProjects([projectId]);
    if (!project) return;
    await Promise.all(
      channels.map((channel) =>
        send(channel, {
          ...alert,
          project: { id: project.id, name: project.name },
          url: linkTo(channel, alert.issue?.id),
        }),
      ),
    );
  }

  return {
    /** Tells the project's channels about an issue, unless there were too many alerts this hour. */
    async notify({ projectId, ...alert }: AlertRequest): Promise<void> {
      const channels = await storage.listAlertChannels(projectId);
      if (channels.length === 0) return;
      const count = await storage.countAlert(projectId, Math.floor(Date.now() / HOUR_MS));
      if (count <= limits.maxAlertsPerHour) await sendToAll(channels, alert);
    },

    /** Says how many alerts were held back in the hours that are over. */
    async sendHeld(): Promise<void> {
      const hour = Math.floor(Date.now() / HOUR_MS);
      const held = await storage.takeHeldAlerts(hour, limits.maxAlertsPerHour);
      for (const { projectId, count } of held) {
        const channels = await storage.listAlertChannels(projectId);
        if (channels.length > 0) await sendToAll(channels, { type: 'alerts.held', count });
      }
    },

    test: (channel: AlertChannel, project: Alert['project']) =>
      send(channel, { type: 'test', project, url: linkTo(channel), issue: exampleIssue() }),
  };
}

export type Alerts = ReturnType<typeof createAlerts>;

/** An address in the web interface, which is served next to the API. */
const linkTo = ({ projectId, serviceUrl }: AlertChannel, issueId?: Issue['id']) =>
  `${serviceUrl}/#/p/${projectId}/issues${issueId ? `/${issueId}` : ''}`;

async function post(url: string, body: string, headers: Record<string, string>): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'Bugtrail', ...headers },
      body,
      // Following one could lead somewhere that was never allowed.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new DeliveryError('The address did not answer.', true);
  }
  await response.body?.cancel();
  if (response.ok) return;
  const { status } = response;
  throw new DeliveryError(`The address answered ${status}.`, status >= 500 || status === 429);
}

/** Signs a request the way https://www.standardwebhooks.com describes, so any library can check it. */
async function signatureHeaders(secret: string, body: string): Promise<Record<string, string>> {
  const id = `msg_${crypto.randomUUID().replaceAll('-', '')}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey(
    'raw',
    fromBase64(secret.replace(/^whsec_/, '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`);
  const signature = await crypto.subtle.sign('HMAC', key, signed);
  return {
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${toBase64(new Uint8Array(signature))}`,
  };
}

export const newSigningSecret = () =>
  `whsec_${toBase64(crypto.getRandomValues(new Uint8Array(32)))}`;
