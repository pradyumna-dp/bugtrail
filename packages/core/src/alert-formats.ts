import type { Issue } from './storage.js';

/** `slack` is also the format of other chat tools, such as Mattermost. */
export const ALERT_KINDS = ['slack', 'discord', 'teams', 'ntfy', 'webhook', 'email'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export interface Alert {
  type: 'issue.created' | 'issue.regressed' | 'alerts.held' | 'test';
  project: { id: string; name: string };
  /** Where to read more in Bugtrail. */
  url: string;
  issue?: Pick<Issue, 'id' | 'type' | 'culprit' | 'platform'> & {
    /** Left out of channels that were told not to include it. */
    message?: string;
    release: string | null;
  };
  /** How many alerts were held back, for `alerts.held`. */
  count?: number;
}

const MAX_TEXT = 300;

/**
 * Text from an event, which anyone may have written, on one line. An "@" cannot call anyone, because
 * an invisible character follows it.
 */
const tame = (text: string) =>
  text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT).replaceAll('@', '@\u200b');

/** As code, chat tools show text as it is: no links, pictures or other formatting. */
const code = (text: string) => `\`${tame(text).replaceAll('`', "'")}\``;

export function titleOf({ type, project, count }: Alert): string {
  switch (type) {
    case 'issue.created':
      return `New error in ${project.name}`;
    case 'issue.regressed':
      return `An error came back in ${project.name}`;
    case 'alerts.held':
      return `${count} more alerts in ${project.name}`;
    case 'test':
      return `Bugtrail can reach you about ${project.name}`;
  }
}

/** The lines below the title. The first two hold text from an event. */
function detailsOf(alert: Alert): { untrusted: string[]; own: string } {
  const { issue } = alert;
  if (alert.type === 'alerts.held') {
    return { untrusted: [], own: 'They were held back to keep this channel readable.' };
  }
  if (!issue) return { untrusted: [], own: 'This is a test. Real alerts look like this.' };
  return {
    untrusted: [
      issue.message ? `${issue.type}: ${issue.message}` : issue.type,
      ...(issue.culprit ? [issue.culprit] : []),
    ],
    own: [issue.platform, issue.release && tame(issue.release)].filter(Boolean).join(' · '),
  };
}

/** The body for each kind of webhook. */
export function webhookBody(kind: Exclude<AlertKind, 'email' | 'ntfy'>, alert: Alert): unknown {
  const title = titleOf(alert);
  const { untrusted, own } = detailsOf(alert);
  switch (kind) {
    case 'slack': {
      const entities = (text: string) =>
        text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      const lines = [`*${entities(title)}*`, ...untrusted.map(code).map(entities), entities(own)];
      return { text: [...lines, `<${alert.url}|Open in Bugtrail>`].join('\n') };
    }
    case 'discord':
      return {
        embeds: [{ title, url: alert.url, description: [...untrusted.map(code), own].join('\n') }],
        allowed_mentions: { parse: [] },
      };
    case 'teams': {
      // Text runs show Markdown as it is; text blocks would turn it into links.
      const run = (text: string) => ({
        type: 'RichTextBlock',
        inlines: [{ type: 'TextRun', text: tame(text), fontType: 'Monospace' }],
      });
      return {
        type: 'message',
        attachments: [
          {
            contentType: 'application/vnd.microsoft.card.adaptive',
            contentUrl: null,
            content: {
              $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
              type: 'AdaptiveCard',
              version: '1.4',
              body: [
                {
                  type: 'RichTextBlock',
                  inlines: [{ type: 'TextRun', text: title, weight: 'Bolder', size: 'Medium' }],
                },
                ...untrusted.map(run),
                {
                  type: 'RichTextBlock',
                  inlines: [{ type: 'TextRun', text: own, isSubtle: true }],
                },
              ],
              actions: [{ type: 'Action.OpenUrl', title: 'Open in Bugtrail', url: alert.url }],
            },
          },
        ],
      };
    }
    case 'webhook': {
      const { type, ...data } = alert;
      return { type, timestamp: new Date().toISOString(), data };
    }
  }
}

/** ntfy takes the topic in the body when it is sent to the address of the server. */
export function ntfyRequest(address: string, alert: Alert): { url: string; body: unknown } {
  const url = new URL(address);
  const path = url.pathname.replace(/\/+$/, '');
  const topic = path.slice(path.lastIndexOf('/') + 1);
  url.pathname = path.slice(0, path.lastIndexOf('/') + 1);
  return {
    url: url.href,
    body: { topic, title: titleOf(alert), message: plainText(alert), click: alert.url },
  };
}

export function plainText(alert: Alert): string {
  const { untrusted, own } = detailsOf(alert);
  return [...untrusted.map((text) => text.replace(/\s+/g, ' ').slice(0, MAX_TEXT)), own].join('\n');
}
