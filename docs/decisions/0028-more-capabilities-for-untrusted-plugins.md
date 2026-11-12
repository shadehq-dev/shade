# 0028 — More capabilities for untrusted plugins

**Status: Accepted** (4 November 2026), **built** the same day. Written for the refinement review's finding on
[0010](0010-services-shade-gives-plugins.md) point 5 (plugins 11), whose amendment of the same day records which of
points 19 to 25 are for trusted plugins only. Dimitri answered its question the same day.

## Context
An untrusted plugin ([0007](0007-trusted-and-untrusted-plugins.md)) runs in the `workerd` sandbox and reaches SHADE only
through the bridge: its kv, its settings, reading published content, emailing the instance's admins, its declared hosts
through the egress, and (to be built, [0023](0023-schedules-for-untrusted-plugins.md)) schedules. Of the capabilities
built on 31 October 2026, `live`, `notify`, `files`, `webhooks` and `queue` are for trusted plugins only, by default
rather than by a reason given for each.

## Decision
1. **`live` opens to untrusted plugins.** A live update says only "ask again" to pages that may already read the route
   ([0010](0010-services-shade-gives-plugins.md) point 24); it carries no data. The bridge gets `live.send(topic)`,
   rate limited per plugin.
2. **`notify` opens to untrusted plugins for the instance's admins only**, as `email.admins` already is: a message to the
   admins now or at a set time, never to another address. Its rate limit per plugin is the bridge's.
3. **`files` stays trusted only for now**: a file can hold a person's data, and finding and erasing it goes through the
   plugin's personal data part, which untrusted plugins do not have.
4. **`webhooks` and `queue` stay trusted only**: both send or run work on the worker that outlives the request, which
   the sandbox's limits do not cover yet.

## Answered (4 November 2026)
- **`files` does not open with a small quota for files without personal data.** It stays trusted only until untrusted
  plugins have a personal data part, so that finding, exporting and erasing reach their files
  ([0018](0018-privacy-and-the-european-market.md)).

## As built (4 November 2026)
- `live` and `notify` are `allowedFor: 'both'`. A sandbox package's public `GET` route may say `live: 'order:{id}'`
  (its `:params` as `{name}`, never cached); a page asking it for updates listens, as for a trusted plugin's route.
- The bridge (`sandboxCall`): `live.send { topic }`; `notify.admins { subject, text, at?, key? }`, one notification
  per active admin (at most 50), now or at `at` under `<key>:<admin id>`; `notify.cancel { key }` calls every copy
  off (`cancelNotificationsUnder`). All count against the bridge's rate limit per plugin (`sandbox.calls`). The
  `shade` module gains `shade.live.send(topic)`, `shade.notify.toAdmins(subject, text, { at, key })` and
  `shade.notify.cancel(key)`.

## Threat model
| Threat | Mitigation | Test |
| --- | --- | --- |
| An untrusted plugin writing to someone other than the admins | The bridge's only notify calls address the active admins | `shade/test/features/plugin-manager/server/untrusted.test.ts`: "gives an untrusted plugin live updates of its routes, and notifications to the admins only (decision 0028)" |
| A live update carrying data | An update says only "changed"; the page asks the route again, which checks as always | same test; `apps/api/src/routes/plugin-live.test.ts`: "streams a route that answers a whole Response, as an untrusted plugin's do, and passes the Response on otherwise (decision 0028)" |
| A plugin without the capabilities using them | Each call checks its capability first | `untrusted.test.ts`: "refuses live and notify calls to an untrusted plugin without the capabilities" |

## Consequences
- An untrusted plugin can keep a page up to date and remind the admins of something later, without being trusted.
- The bridge gains two calls, each checked against the capability first, as every call is.
