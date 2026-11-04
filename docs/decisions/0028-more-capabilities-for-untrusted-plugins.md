# 0028 — More capabilities for untrusted plugins

**Status: Accepted** (4 November 2026), **to be built**. Written for the refinement review's finding on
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

## Consequences
- An untrusted plugin can keep a page up to date and remind the admins of something later, without being trusted.
- The bridge gains two calls, each checked against the capability first, as every call is.
