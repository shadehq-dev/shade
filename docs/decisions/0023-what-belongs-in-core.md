# 0023 — What belongs in core: the kernel, its guarantees and the plugin platform

**Status: Proposed** (15 November 2026). Nothing built yet; the review's batches apply it
(`plans/core-principles-review-2026-11-15.md` in the workspace). Decision [0004](0004-the-code-and-the-api.md) keeps
deciding how core's code is layered; this record decides what is in core at all.

## Context
Core grew to 36 features, about 73k lines and 80 tables in four weeks. Most of it came from good reasons one at a time:
a plugin might need it, a competitor has it, a review found it missing. Seen together (15 November 2026):
- The five official plugins use 37 of 52 manifest parts, 18 of 28 capabilities and 3 of 9 hooks. website carries the
  content pipeline alone; commerce is the only user of payments, queue jobs, files, webhooks and live; appointments the
  only user of calendars and notify.
- Several parts have no user at all: the plugin cache, WebSockets, data tasks, form deliveries to plugins, plugin
  dependencies, process supervision, side containers.
- Core holds how a team works: scheduled publishing, review requests, releases, translation state, entry import. These
  are choices a client makes, and they make the editor and the publishing part harder to change.
- Nine mechanisms decide what someone may do (roles, plugin defaults, custom roles, plugin team roles, field rules,
  entry limits, groups, token kinds, user abilities) with four overlapping lists of what is never allowed.
- The decision records total about 192k words.

Dimitri asked to step back (15 November 2026): SHADE's core has to be strict, but leave freedom outside, and give less
by default than WordPress does. Plugins are where people build what they need.

## Decision
1. **Core is three things.**
   - The **content kernel**: collections, entries and their versions, the published pointer, languages, the trash,
     media and its storage, paths.
   - The **guarantees only core can give**: permissions, data integrity, privacy, audit, security, limits.
   - The **plugin platform**: loading, the manifest, capabilities, packages and their trust, the lifecycle, the general
     extension points.

   Everything else is a plugin, official ones included.
2. **The entry test.** A capability is in core only if it is one of those guarantees, or at least two plugins use it
   today. "A plugin might want it" is not enough; neither is "another CMS has it".
3. **Strict inside, few general doors outside.** Core offers general extension points (collections, json fields with
   a plugin's check, hooks and one event bus, routes, admin and editor slots, data sources) rather than a manifest
   part for each need. A new door needs a second user, like any capability.
4. **No product opinions in core.** Core knows draft and published. How a team works with them (schedules, reviews,
   releases, comments, translation workflow) is a plugin's choice. One guarantee stays core's: what the AI writes is a
   draft, and a person publishes it.
5. **Optional means removable.** What an instance can do without isn't always loaded, migrated and secured. Shared
   services core still ships (email, files, live, search, visitor accounts, forms intake) can be switched off without
   their code running.
6. **A complexity budget.** A feature is explained on one page; every table has an owner and a reason; a decision
   record fits a few pages, with its history in an appendix.
7. **Built but unused is frozen or removed.** Nothing new is built on a part until it has a user; a part with no user
   by its next review is removed (git keeps it).
8. **Third-party plugins stay.** The untrusted sandbox and the approval flow ([0007](0007-trusted-and-untrusted-plugins.md))
   stay part of SHADE (Dimitri, 15 November 2026), and are refactored: trust becomes one property of a capability
   instead of a second path through every capability and manifest part, consent becomes one install screen with a
   switch per optional capability, and kv stays as the sandbox's storage.
9. **Moving a part out needs its door first.** A part leaves core only once the plugin platform offers what the plugin
   will need (an editor slot, a save hook with the previous data, publishing several entries in one transaction, timed
   jobs, an event), built as a general door in its own change, before the move.
10. **Paused work is judged by this record.** KA15–KA17, KA4, the quick wins, the update and fleet items and the
    AI-native pass resume only after each is checked against points 1–7; what fails becomes a plugin or is dropped.

## Rejected alternatives
- **Removing the sandbox and approvals.** About 6k lines no official plugin uses, but safe third-party plugins are part
  of what SHADE offers against WordPress (Dimitri, 15 November 2026). Refactored instead (point 8).
- **Keeping everything and only adding the missing doors.** Core would keep growing with every review, and every
  instance would carry, migrate and defend code it doesn't use.
- **One rewrite.** Nothing is in production, but a rewrite stops everything at once; the review's batches each ship
  with their migration and tests.
- **Admin-defined content types to give clients freedom.** Freedom outside core comes from plugins (point 3); core
  running schema migrations from the admin is a decision of its own, not part of this one.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A move to a plugin loses a check core made (permissions, field rules, audit) | The plugin calls the same SDK checks (`assertCan`, `recordAudit`, the entry service's save path); a move keeps its tests and adds a permission sweep for the plugin's routes | (to be built) per batch |
| AI drafts published without a person once reviews leave core | The rule stays in core's publish path, not in the review plugin (point 4) | (to be built) a publishing test: "an AI-written version can't be published by the AI or a token" |
| Removing a frozen part breaks a client | Nothing is in production; a part is removed only after a review finds no user | the review's evidence per part |

## Consequences
- Core shrinks by about a fifth; tables go from 80 to about 60, capabilities from 28 to about 18.
- New official plugins: an editorial plugin (schedules, reviews, releases, translation state, comments), import and
  export, CDN purging, the forms builder; calendars move into appointments; payments becomes an official payments plugin
  (Dimitri, 15 November 2026), which commerce and later appointments' deposits call.
- The plugin platform grows a few general doors (point 9) and loses the parts nobody uses.
- The permission model becomes one: action sets for principals, a token as its owner's set intersected with its own,
  and one table of what each kind of principal may never do.

## Revisit when
- A second plugin needs a part that left core: it may come back, through the entry test.
- Third-party plugins don't arrive by the first stable release plus a year: the sandbox's place is looked at again.
- Clients ask for content types they make themselves.

## History
- 15 November 2026: proposed after the core principles review.
