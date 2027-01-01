# What Bugtrail stores about people

You run Bugtrail yourself, so the data stays in your own database. This page says what can end up there, and how to keep
less of it.

| What                                                           | Kept                   | How to change it                                                                                  |
| -------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------- |
| **User ID**, which your app passes with `setUser`              | Yes                    | Settings > Privacy, or do not pass one                                                            |
| **IP address** of the browser or device                        | No                     | Settings > Privacy                                                                                |
| **Install ID**, a random ID that the web and Android SDKs make | Yes                    | `installId: false` in the web SDK; Android always sends it, and a new installation gets a new one |
| **Page address and browser**, from the web SDK                 | Yes                    | `beforeSend`                                                                                      |
| **Error messages, tags and context**                           | Yes                    | `beforeSend`, or `scrubRules` in `bugtrail.config.ts`                                             |
| Emails, passwords, tokens and card-like numbers                | Removed before storing | `scrubRules` removes more                                                                         |

- The settings are for each project, need the admin role, and apply to new events within a minute. The Activity page
  shows who changed them.
- With user IDs off, the server removes them before an event is queued or stored. The app still sends them, so do not
  call `setUser` if they must not leave the device.
- An IP address is only kept for errors from browsers and devices. For a server, it would be the server's own.
- Everyone who can open the project sees these values, and so does anyone with a read key. Coding agents that connect
  over MCP do not.
- To count affected users, each issue keeps a hash of the user ID, or of the install ID when there is none, until the
  issue is deleted. Deleting someone's data without dates removes theirs.
- [Alerts](alerts.md#what-leaves-bugtrail) send part of an error to another service, if a project's admin sets them up.
- Events are deleted after `retention.eventDays`, 30 days by default.
- To answer a request to erase someone's data, use Settings > Delete data. It finds events by user ID, by install ID, or
  by text such as an IP address.

## Your responsibility

User IDs, install IDs and IP addresses are personal data under many privacy laws, such as the GDPR. You decide what to
collect. Before you do, check which laws apply to you, tell your users, and ask for consent where that is needed.

Bugtrail is a tool that you run yourself. Its authors do not receive or see your data, and are not responsible for how
you use it or for whether that use follows the law. Bugtrail comes without warranty, under the
[Apache 2.0 licence](../LICENSE). This page is not legal advice.
