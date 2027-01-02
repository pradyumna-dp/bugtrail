# Alerts

Bugtrail can tell you about an error that was never seen before, and about a resolved one that comes back. Repeats of a
known error send nothing. Set it up for each project under **Settings > Alerts**; you need the admin role.

## Where alerts can go

<!-- logos -->

| Choose               | For                                                                                                | What you need                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Slack and others** | Slack, and tools that take Slack's webhook format, such as Mattermost and Zulip (both open source) | An incoming webhook address                                                                              |
| **Discord**          | A Discord channel                                                                                  | Edit channel > Integrations > Webhooks                                                                   |
| **Microsoft Teams**  | A channel or chat                                                                                  | A workflow that posts when a webhook request is received. The older connectors were retired by Microsoft |
| **ntfy**             | Your phone or desktop, open source, on ntfy.sh or your own server                                  | A topic address, and an access token if the topic needs one                                              |
| **Email**            | Up to 5 people, through your own mail service                                                      | An SMTP server, a user name and a password or key                                                        |
| **Webhook**          | Any other tool, or your own code                                                                   | An `https://` address that takes JSON                                                                    |

After you add a channel, press **Send test**. If an alert does not get through, the channel shows why, and the health
page points to it. A failed webhook is tried once more after a second; an email is not, because it may have been sent.

### Email with Gmail

Server `smtp.gmail.com`, port `465`, and your full Gmail address as the user name. Turn on 2-Step Verification for the account and create an **app password**; your
normal password does not work. An app password can also read the mailbox, so use a separate account for this. Gmail
limits how many emails an account may send a day.

One channel sends to up to five addresses, which see each other. If the mail server refuses one of them, the others still
get the email, and the channel shows which one it was. The email comes as HTML and as plain text. Its logo is part
of it, so opening one loads nothing from anywhere.

A mail service with a key that can only send is safer. Any service with SMTP works on port 465, 587, 2465, 2525 or 2587.
The connection is always encrypted; Bugtrail refuses to send a password without that.

### Your own webhook

Each request is a `POST` with JSON:

```json
{
  "type": "issue.created",
  "timestamp": "2026-12-31T10:00:00.000Z",
  "data": {
    "project": { "id": "…", "name": "Shop" },
    "url": "https://errors.example.com/#/p/…/issues/…",
    "issue": {
      "id": "…",
      "type": "TypeError",
      "message": "Cannot read properties of undefined",
      "culprit": "submit (checkout.ts)",
      "platform": "web",
      "release": "2.4.1",
      "environment": "production",
      "seenAt": "2026-12-31T09:59:58.000Z"
    }
  }
}
```

`type` is `issue.created`, `issue.regressed`, `alerts.held` (with a `count`) or `test`. Requests are signed as
[Standard Webhooks](https://www.standardwebhooks.com) describes, so check them with one of its libraries and the signing
secret that Bugtrail shows once. The message comes from your app's users, so treat it as untrusted text.

## What leaves Bugtrail

Errors stay in your own database, but an alert goes to another service. Each one holds:

- the project's name and a link to the issue
- the kind of error, the place in your code, the platform, release and environment, and the time
- the error's message, unless you turn that off for the channel

It never holds user IDs, install IDs, IP addresses, stack traces, tags or context. Emails, tokens and card-like numbers
are removed from messages before they are stored, but a message can still hold private data that no rule recognises.
Turn the message off if that must not reach the other service. Whether you may send this data there is
[yours to check](privacy.md#your-responsibility).

## How addresses and passwords are kept

- A webhook address works like a password: whoever has it can post to your channel. So addresses, tokens and mail
  passwords are all **encrypted** (AES-256-GCM) before they are stored in your database.
- The key is not in the database. On Cloudflare it is the secret `BUGTRAIL_SECRET`, which `bugtrail deploy` creates with
  random contents and never shows. [On your own server](server.md#settings) it is the setting of the same name in `.env`.
- Bugtrail shows none of them again, not even to an admin. To change one, delete the channel and add it again. The
  Activity page shows who did.
- A copy of the database alone is not enough to read them. Someone who controls your Cloudflare account or your
  server, or can change the code that runs there, still can.
- If `BUGTRAIL_SECRET` is lost or changed, stored channels stop working and have to be added again. Nothing else in
  Bugtrail depends on it.

To create the key by hand, such as when Bugtrail is part of your own Worker:

```sh
npx bugtrail secret --remote   # on Cloudflare; keeps an existing one
npx bugtrail secret            # in .dev.vars, for wrangler dev
```

## Limits

A project sends at most 10 alerts an hour. The rest are held back, and the next hourly cleanup says how many there were.
Change it in `bugtrail.config.ts`, or on a server in the file of [`BUGTRAIL_CONFIG`](server.md#settings):

```ts
limits: { maxAlertsPerHour: 20 },
```

Alerts only go to `https://` addresses on the internet, so that a project's admin cannot make your server call something
private. If you run Bugtrail inside your own network and need that, set `alerts: { allowPrivateAddresses: true }`.
