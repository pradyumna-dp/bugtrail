import { EMAIL_LOGO } from './email-logo.generated.js';
import type { Picture } from './smtp.js';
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
    environment: string | null;
    /** When it happened, in Unix milliseconds. */
    seenAt: number;
  };
  /** How many alerts were held back, for `alerts.held`. */
  count?: number;
}

/** What a test sends, so that people see what a real alert looks like. */
export const exampleIssue = (): NonNullable<Alert['issue']> => ({
  id: 'example',
  type: 'TypeError',
  message: "Cannot read properties of undefined (reading 'price')",
  culprit: 'PriceLabel (cart.tsx)',
  platform: 'web',
  release: '1.4.0',
  environment: 'production',
  seenAt: Date.now(),
});

const MAX_TEXT = 300;
/** Invisible, and enough to stop a program from seeing a link or a name to call. */
const GAP = '\u200b';

const PLATFORMS: Record<string, string> = {
  web: 'Web',
  android: 'Android',
  ios: 'iOS',
  desktop: 'Desktop',
  node: 'Node.js',
  java: 'Java',
  go: 'Go',
  rust: 'Rust',
};

/** The colours of the dashboard, for what each alert is about. */
const LOOKS = {
  'issue.created': { label: 'New error', color: '#c2261c', tint: '#feeceb', teams: 'attention' },
  'issue.regressed': { label: 'Came back', color: '#ab1470', tint: '#fde8f4', teams: 'warning' },
  'alerts.held': { label: 'Held back', color: '#8a5200', tint: '#fdf1d8', teams: 'warning' },
  test: { label: 'Test', color: '#2450e0', tint: '#e9eeff', teams: 'accent' },
} as const;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
/** Text from an event, which anyone may have written, with nobody to call. */
const tame = (text: string) => oneLine(text).replaceAll('@', `@${GAP}`);
/** The same without anything that a mail program would turn into a link. */
const unlinked = (text: string) => oneLine(text).replace(/(?<=\w)([.@]|:\/\/)(?=\w)/g, `$1${GAP}`);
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
      return `Test alert for ${project.name}`;
  }
}

/** A sentence of Bugtrail's own about the alert. */
function noteOf({ type }: Alert): string {
  switch (type) {
    case 'issue.created':
      return 'This error was never seen before.';
    case 'issue.regressed':
      return 'It was marked as resolved, and has now happened again.';
    case 'alerts.held':
      return 'There were too many alerts in one hour, so these were held back to keep this readable.';
    case 'test':
      return 'It works. The error below is made up, to show what a real alert looks like.';
  }
}

/** The error on one line. */
const headline = ({ issue }: Alert) =>
  issue && (issue.message ? `${issue.type}: ${issue.message}` : issue.type);

/** Name and value, both short. The values come from the app that sent the error. */
function factsOf({ issue }: Alert): [name: string, value: string][] {
  if (!issue) return [];
  const facts: [string, string | null][] = [
    ['Where', issue.culprit],
    ['Platform', PLATFORMS[issue.platform] ?? issue.platform],
    ['Release', issue.release],
    ['Environment', issue.environment],
  ];
  return facts.filter((fact): fact is [string, string] => Boolean(fact[1]));
}

/** "31 Dec 2026, 08:40 UTC" */
const timeOf = (time: number) =>
  `${new Date(time).toUTCString().slice(5, 16).replace(/^0/, '')}, ${new Date(time).toISOString().slice(11, 16)} UTC`;

/** The body for each kind of webhook. */
export function webhookBody(kind: Exclude<AlertKind, 'email' | 'ntfy'>, alert: Alert): unknown {
  switch (kind) {
    case 'slack':
      return slackBody(alert);
    case 'discord':
      return discordBody(alert);
    case 'teams':
      return teamsBody(alert);
    case 'webhook': {
      const { type, issue, ...data } = alert;
      const { seenAt = 0, ...details } = issue ?? {};
      return {
        type,
        timestamp: new Date().toISOString(),
        data: {
          ...data,
          ...(issue && { issue: { ...details, seenAt: new Date(seenAt).toISOString() } }),
        },
      };
    }
  }
}

/** Slack shows the blocks. Tools that only know the format's basics show the text. */
function slackBody(alert: Alert) {
  const safe = (text: string) =>
    text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const title = titleOf(alert);
  const error = headline(alert);
  const facts = factsOf(alert);
  const link = `<${alert.url}|Open in Bugtrail>`;
  const section = (text: string) => ({ type: 'section', text: { type: 'mrkdwn', text } });
  return {
    text: [
      `*${safe(title)}*`,
      ...(error ? [safe(code(error))] : [safe(noteOf(alert))]),
      ...(facts.length > 0
        ? [facts.map(([name, value]) => `${name}: ${safe(code(value))}`).join('  ')]
        : []),
      link,
    ].join('\n'),
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: title.slice(0, 150) } },
      ...(error ? [section(`\`\`\`${safe(tame(error).replaceAll('`', "'"))}\`\`\``)] : []),
      ...(facts.length > 0
        ? [
            {
              type: 'section',
              fields: facts.map(([name, value]) => ({
                type: 'mrkdwn',
                text: `*${name}*\n${safe(code(value))}`,
              })),
            },
          ]
        : []),
      section(`*${link}*`),
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: [safe(noteOf(alert)), ...(alert.issue ? [timeOf(alert.issue.seenAt)] : [])].join(
              '  ·  ',
            ),
          },
        ],
      },
    ],
  };
}

function discordBody(alert: Alert) {
  const error = headline(alert);
  return {
    username: 'Bugtrail',
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: titleOf(alert).slice(0, 250),
        url: alert.url,
        color: Number.parseInt(LOOKS[alert.type].color.slice(1), 16),
        description: [
          ...(error ? [`\`\`\`\n${tame(error).replaceAll('`', "'")}\n\`\`\``] : []),
          noteOf(alert),
        ].join('\n'),
        fields: factsOf(alert).map(([name, value]) => ({ name, value: code(value), inline: true })),
        footer: { text: `Bugtrail · ${LOOKS[alert.type].label}` },
        timestamp: new Date(alert.issue?.seenAt ?? Date.now()).toISOString(),
      },
    ],
  };
}

/** An Adaptive Card. Text runs show text as it is; other elements would read it as Markdown. */
function teamsBody(alert: Alert) {
  const { label, teams } = LOOKS[alert.type];
  const error = headline(alert);
  const text = (value: string, look: object = {}) => ({
    type: 'RichTextBlock',
    spacing: 'Small',
    inlines: [{ type: 'TextRun', text: tame(value), ...look }],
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
          msteams: { width: 'Full' },
          body: [
            {
              type: 'Container',
              style: teams,
              bleed: true,
              items: [
                text(label, { weight: 'Bolder', size: 'Small' }),
                text(titleOf(alert), { weight: 'Bolder', size: 'Large' }),
              ],
            },
            ...(error
              ? [
                  {
                    type: 'Container',
                    style: 'emphasis',
                    items: [text(error, { fontType: 'Monospace' })],
                  },
                ]
              : []),
            ...factsOf(alert).map(([name, value]) => ({
              type: 'ColumnSet',
              spacing: 'Small',
              columns: [
                { type: 'Column', width: '110px', items: [text(name, { isSubtle: true })] },
                { type: 'Column', width: 'stretch', items: [text(value)] },
              ],
            })),
            text(noteOf(alert), { isSubtle: true, size: 'Small' }),
          ],
          actions: [{ type: 'Action.OpenUrl', title: 'Open in Bugtrail', url: alert.url }],
        },
      },
    ],
  };
}

/** ntfy takes the topic in the body when it is sent to the address of the server. */
export function ntfyRequest(address: string, alert: Alert): { url: string; body: unknown } {
  const url = new URL(address);
  const path = url.pathname.replace(/\/+$/, '');
  const topic = path.slice(path.lastIndexOf('/') + 1);
  url.pathname = path.slice(0, path.lastIndexOf('/') + 1);
  const facts = factsOf(alert).map(([, value]) => oneLine(value));
  const error = headline(alert);
  return {
    url: url.href,
    body: {
      topic,
      title: titleOf(alert),
      message: [error ? oneLine(error) : noteOf(alert), facts.join(' · ')]
        .filter(Boolean)
        .join('\n'),
      // ntfy shows these names as pictures.
      tags: [
        {
          'issue.created': 'beetle',
          'issue.regressed': 'repeat',
          'alerts.held': 'bell',
          test: 'wave',
        }[alert.type],
      ],
      priority: alert.type.startsWith('issue.') ? 4 : 3,
      click: alert.url,
      actions: [{ action: 'view', label: 'Open in Bugtrail', url: alert.url }],
    },
  };
}

export interface Email {
  subject: string;
  text: string;
  html: string;
  pictures: Picture[];
}

const LOGO_ID = 'logo@bugtrail';

/** An email that brings its own logo and loads nothing from anywhere, so opening it tells nobody. */
export function emailOf(alert: Alert, channel: string, settingsUrl: string): Email {
  const { label, color, tint } = LOOKS[alert.type];
  const title = titleOf(alert);
  const error = headline(alert);
  const facts: [string, string][] = [
    ...factsOf(alert).map(([name, value]): [string, string] => [name, unlinked(value)]),
    ...(alert.issue ? [['Seen', timeOf(alert.issue.seenAt)] as [string, string]] : []),
  ];
  const why = `You get this because “${channel}” in ${alert.project.name} sends alerts to this address. An admin can change that under Settings > Alerts.`;
  const text = [
    title,
    noteOf(alert),
    ...(error ? [unlinked(error)] : []),
    ...(facts.length > 0 ? [facts.map(([name, value]) => `${name}: ${value}`).join('\n')] : []),
    `Open in Bugtrail: ${alert.url}`,
    `--\n${why}\n${settingsUrl}`,
  ].join('\n\n');

  const safe = (value: string) =>
    value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
  const mono = "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Courier New',monospace";
  const rows = facts
    .map(
      ([name, value]) =>
        `<tr><td class="muted" valign="top" width="110" style="padding:5px 12px 5px 0;${font};font-size:14px;line-height:20px;color:#586073">${name}</td><td class="ink" valign="top" style="padding:5px 0;${name === 'Where' ? mono : font};font-size:14px;line-height:20px;color:#0f1320;word-break:break-word">${safe(value)}</td></tr>`,
    )
    .join('');
  // Tables and styles on each element, because mail programs ignore most of what browsers know.
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<title>${safe(title)}</title>
<style>
@media (prefers-color-scheme: dark) {
  .page { background: #07080b !important; }
  .card { background: #16181e !important; border-right-color: #252932 !important; border-bottom-color: #252932 !important; border-left-color: #252932 !important; }
  .ink { color: #f0f2f6 !important; }
  .muted { color: #9da4b3 !important; }
  .box { background: #0b0d11 !important; border-color: #252932 !important; color: #f0f2f6 !important; }
  .rule { border-color: #252932 !important; }
}
@media (max-width: 480px) {
  .pad { padding-left: 22px !important; padding-right: 22px !important; }
}
</style>
</head>
<body class="page" style="margin:0;padding:0;background:#eff1f5">
<div style="display:none;max-height:0;overflow:hidden">${safe(error ? unlinked(error) : noteOf(alert))}</div>
<table class="page" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eff1f5"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 6px 16px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td width="28" height="28" valign="middle"><img src="cid:${LOGO_ID}" width="28" height="28" alt="" style="display:block;border:0"></td>
<td class="ink" style="padding-left:10px;${font};font-size:16px;font-weight:700;color:#0f1320">Bugtrail</td>
</tr></table>
</td></tr>
<tr><td class="card" style="background:#ffffff;border:1px solid #e4e7ed;border-top:4px solid ${color};border-radius:14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td class="pad" style="padding:28px 32px 0">
<span style="display:inline-block;padding:3px 11px;border-radius:12px;background:${tint};${font};font-size:12px;line-height:18px;font-weight:700;color:${color}">${label}</span>
<h1 class="ink" style="margin:14px 0 6px;${font};font-size:22px;line-height:28px;font-weight:700;color:#0f1320">${safe(title)}</h1>
<p class="muted" style="margin:0;${font};font-size:15px;line-height:22px;color:#586073">${noteOf(alert)}</p>
</td></tr>
${
  error
    ? `<tr><td class="pad" style="padding:20px 32px 0"><div class="box" style="padding:14px 16px;border:1px solid #e4e7ed;border-radius:10px;background:#f4f6f9;${mono};font-size:14px;line-height:21px;color:#0f1320;word-break:break-word">${safe(unlinked(error))}</div></td></tr>`
    : ''
}
${rows ? `<tr><td class="pad" style="padding:18px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr>` : ''}
<tr><td class="pad" style="padding:24px 32px 30px"><a href="${safe(alert.url)}" style="display:inline-block;padding:12px 24px;border-radius:22px;background:#2c5bf2;${font};font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">Open in Bugtrail</a></td></tr>
</table>
</td></tr>
<tr><td class="muted" style="padding:18px 10px 0;${font};font-size:12.5px;line-height:19px;color:#586073">${safe(why)} <a class="muted" href="${safe(settingsUrl)}" style="color:#586073">Alert settings</a></td></tr>
</table>
</td></tr></table>
</body>
</html>
`;
  const subject = error
    ? `[${alert.project.name}] ${label}: ${oneLine(error).slice(0, 110)}`
    : `[${alert.project.name}] ${title}`;
  return {
    subject,
    text,
    html,
    pictures: [{ id: LOGO_ID, name: 'bugtrail.png', type: 'image/png', base64: EMAIL_LOGO }],
  };
}
