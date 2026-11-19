# 0012 — Drafts, scheduled publish, reviews and releases

**Status: Accepted** (21 October 2026). Built. Consolidates the old records 0035, 0037 and 0038, with the workflow
parts of old 0003 (drafts and history), old 0036 (review workflows build on custom roles) and old 0059 (point 2:
publish prechecks and `versionsAwaitingPublish`; the scheduled-publish schedule on the API's pool).

## Context
Dimitri chose the editorial workflow in October 2026: "publish on 1 December at 09:00, followed by a rebuild" (scheduled
publishing); "a role that writes but cannot publish, 'submit for review', approve or send back with a comment, in the
same comparison as the AI change review (which becomes one case of it)" (reviews); and "changes across several pages
that go live together, at a set time or with one click" (releases). They work on any collection with drafts: core's, a
plugin's own, and the website plugin's pages and posts ([0013](0013-website-editing-is-an-official-plugin.md)).

The second architecture review found that schedules and releases published the latest version at run time, so edits made
after scheduling went live unreviewed. Both now publish the version saved when it was scheduled or added.

Pages are no longer core's: the page editor and `pages.publish` of old 0035 are the website plugin's pages collection
and its `collections.<slug>.publish` action. Nothing else about the workflow changed with that.

**Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): **scheduled publish**
(was scheduled publishing, "schedules"); "schedule" alone names timed work, so core's run that publishes them is the
scheduled-publish schedule (was the schedules job); **rebuild** (was deploy: asking the frontends to build; "deploy" now
means only shipping a new SHADE image); team members (was editors, except the `editor` role and the entry editor). The
code keeps some old names: the table `scheduled_publications`, the routes `/api/schedules` and `schedules.test.ts`.

## Decision
### Drafts and versions
1. **Every collection with drafts keeps a working copy and versions**
   ([0005](0005-collections-fields-languages-and-media.md)): the main table is the working copy, `<collection>_versions`
   holds immutable snapshots with the same typed columns, and `published_version_id` points at the live one. Collections
   without drafts are live on save. Every entry keeps its history and can be rolled back.
2. **Comparison per field and per node.** Versions are compared on the server (`compareEntryVersions`,
   `GET /api/collections/:slug/:id/versions/:versionId/changes`) for the version history, reviews and AI changes, field
   by field. A json field's changes are described by the plugin that checks it (`changes` in `fieldChecks`,
   [0005](0005-collections-fields-languages-and-media.md) point 6a); core does not recognise a tree by its shape. The
   website plugin lists a page's node tree node by node (`summarizeChanges` of `@shadestack/tree`, on `diffTrees`,
   [0014](0014-pages-are-a-typed-node-tree.md)): added, removed (a subtree once, by its top node), moved and changed
   with the fields, each with the node's first words; at most 200, the rest counted. Versions hold the tree and the
   fields only: a site's styles and animations are kept beside them, and the website plugin's comparison says what
   changed. A page's own styles and animations go live with that page's publish; a change of them is a new version
   of it carrying their mark ([0013](0013-website-editing-is-an-official-plugin.md) point 6). The website editor publishes (or submits for review) from its own header and shows
   a page's versions there ([0021](0021-editing-over-the-real-frontend.md)).
3. **What waits to be published is named.** `versionsAwaitingPublish` (in the SDK) gives the versions of an entry that
   an open release, a pending schedule or a pending review keeps. Each keeps its version only after reading it again
   with the entry's row locked (`FOR SHARE`, against a save's `FOR UPDATE`), and refuses with CONFLICT when a save came
   in between. Unpublishing keeps no version. What a plugin keeps beside an entry's versions (the website plugin's local
   styles) stays while one of them has it.
4. **Publish prechecks run before the publish's transaction.** A plugin's slow publish check (the website plugin's
   accessibility check, [0016](0016-accessibility-blocks-only-wcag-failures.md)) is a `publishPrechecks` entry: it runs
   on the version being published, before the transaction (a release's: before its one transaction), so it holds no
   pooled connection and no row lock. Its result reaches the check as `entry.prechecked`; in the transaction core
   refuses with CONFLICT when the entry was saved meanwhile (unless the publish named a version by id).

### Scheduled publish
5. **Per page or entry, publish or unpublish at a time.** A team member who may publish it
   (`collections.<slug>.publish`) schedules it from the entry editor (and the website plugin's page editor). Only
   collections with drafts.
6. **The time is the site's time zone** (Site settings, *Time zone*, Europe/Amsterdam by default), entered as a date and
   a time, stored as an instant, in the future and at most a year ahead.
7. **One of each per item**: at most one pending publish and one pending unpublish; scheduling again replaces the
   pending one. Both together make "live from … until …".
8. **What is published is the version saved when it was scheduled.** Later edits are not part of it: the entry editor
   marks the schedule "edited since", and scheduling again takes the newer version.
9. **It runs as the team member who scheduled it, with their rights at that moment** (their custom role then included).
   The scheduled-publish schedule itself runs as the system ([0006](0006-accounts-roles-and-permissions.md) point 14)
   only to find what is due; each publish runs as the team member who scheduled it. A team member who was deactivated
   or lost the permission makes it fail visibly. The publish is audited as theirs, noted as scheduled.
10. **A core schedule checks every minute** (the scheduled-publish schedule, `publishing.schedules`), on the worker
    container role, on its Redis lease ([0002](0002-an-instance-anywhere-docker-runs.md),
    [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)), with no fallback to the admin container role.
    So a scheduled publish runs within about a minute. It runs each due one on the API's own pool, not inside the
    schedule runner's transaction, so a later schedule's precheck never runs while an earlier publish's row locks are
    held. Each due one is claimed first (pending to running, in one conditional update), so two runs publish it once;
    one left running by a run that stopped is due again after 10 minutes. A schedule publishes in its own transaction
    and is marked done after it: a process that stops between the two publishes the same version again, which changes
    nothing. Publishing requests the rebuild as usual (the rebuild debounce applies). Purging frontends' HTTP caches on
    publish is decided in [0017](0017-frontends-and-the-rendering-core.md) point 11, built on 14 November 2026.
11. **Pending, done, failed or canceled** stay visible beside the item; a failed one names the reason (required fields
    left empty). A schedule can be canceled before it runs; one whose page or entry was deleted is canceled when its
    time comes. Table `scheduled_publications`, routes under `/api/schedules`.

### Review workflows
12. **Who writes, who publishes.** A role that may update a collection's entries but not publish them (a custom role,
    [0006](0006-accounts-roles-and-permissions.md)) gets **Submit for review** where others have *Publish*, with an
    optional note.
13. **A review request is about one version**: the latest when it is submitted. At most one pending request per item;
    submitting again replaces it. Editing after submitting is allowed: the reviewer sees the item changed since, and
    approving still publishes the version that was submitted and reviewed.
14. **Reviewers are those who may publish it.** The **Reviews** screen lists what they may publish and is waiting:
    review requests (note, who, when) and the AI's changes nobody reviewed yet. The AI change review is one case of
    reviewing: same list, same comparison, with the live version (or, for AI changes, the version before).
15. **Approve** publishes the submitted version (the AI's, for AI changes) as the reviewer, with an optional comment.
    **Send back** needs a comment and publishes nothing; for AI changes the counterpart is *Revert*.
16. **The writer sees the outcome** in the editor: pending, approved, or sent back with the comment. A sidebar badge
    counts what waits for the reviewer.
17. **Audited**: `reviews.submit`, `reviews.approve`, `reviews.send-back`, `reviews.withdraw`, and the publish itself as
    the reviewer's. Table `review_requests`, routes under `/api/reviews`. A plugin acting as itself cannot use the
    review queue (`assertSignedIn`).

### Releases
18. **A release is a named list of pages and entries** ("Spring campaign"), each to be published or unpublished. Team
    members add content from the editor (**Add to release**) and remove it on the release's screen. An item is in at
    most one open release.
19. **What goes live is the version saved when it was added**; later edits are marked "edited since", and adding again
    takes the newer version.
20. **All or nothing.** Publishing a release publishes and unpublishes every item in one transaction (the publish
    services' nested transactions become savepoints). When one item cannot go live (required fields empty, missing alt
    text, no permission, deleted), nothing goes live and the release lists which items failed and why. Rebuilds and
    plugin hooks run once, after the commit. Each item's prechecks run before that transaction.
21. **Now or at a set time.** **Publish now**, or a time through the scheduler (a schedule whose target is the release),
    run as the team member who scheduled it with their rights then; when it fails, the release stays open with the
    reason. Deleting a release cancels its schedule.
22. **Permissions.** `releases.read` and `releases.manage` (admins and editors; never the `ai` role, never over MCP,
    never grantable to a plugin, [0008](0008-one-capabilities-declaration.md)). Publishing also needs the publish
    permission of every item, checked per item: a custom role that may publish only posts cannot publish a release with
    a page in it.
23. **Audited**: `releases.create`, `releases.update`, `releases.delete`, `releases.add`, `releases.remove`,
    `releases.publish`, and each item's own publish entry noted with the release's name. Tables `releases` and
    `release_items`, routes under `/api/releases`.

### Not now
- An overview of everything scheduled across the site (the API lists it).
- Scheduling a specific older version.
- Email notifications to reviewers and writers (the badge and the entry editor show the state). Notify exists, by email
  only ([0010](0010-services-shade-gives-plugins.md) point 25), but it is a capability for plugins; reviews do not use
  it.
- Reviewing several items as one (that is a release).
- Reverting a whole release in one step.
- Releases of media, the theme or settings.

## Rejected alternatives
- **Publishing the latest version at run time** (how schedules and releases first worked): edits made after scheduling
  or adding went live unreviewed, as the scheduler (the second architecture review).
- **Running a scheduled publish with the rights the team member had when scheduling**: one who lost the right, or was
  deactivated, would still publish.
- **Running due scheduled publishes inside the scheduled-publish schedule's transaction**: a schedule's precheck would
  wait while an earlier publish's row locks are held.
- **Reviewers chosen per request**: reviewers are those who may publish the item; nothing to keep in sync.
- **A separate AI change review**: one queue and one comparison for every review.
- **A release partly published**: all or nothing in one transaction, so a campaign never goes half live.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A scheduled publish with rights the team member lost, or after they were deactivated | Runs as the team member with their rights at run time; fails visibly | `shade/test/features/publishing/server/schedules.test.ts`: "cancels when the page is gone, and fails visibly when the editor was deactivated", "runs with the custom role the editor has then (decision 0006)" |
| Scheduling in the past, too far ahead, without drafts, or without the right | Refused | `schedules.test.ts`: "refuses times in the past or more than a year ahead, collections without drafts, and editors without the right" |
| Edits made after scheduling or adding going live unreviewed | The version saved when scheduled or added is published | `schedules.test.ts`: "publishes the version saved when it was scheduled; later edits wait (decision 0012)"; `shade/test/features/publishing/server/releases.test.ts`: "publishes the version saved when an item was added; later edits wait (decision 0012)" |
| A review approving a different version than was reviewed | Approve publishes the submitted version, as the reviewer | `shade/test/features/publishing/server/reviews.test.ts`: "a writer submits, a reviewer approves: the submitted version is published, by the reviewer"; e2e `reviews.spec.ts`: "a writer submits for review, a reviewer sends back and then approves" |
| Sending back without saying why, or two pending requests for one item | A comment is required; resubmitting replaces | `reviews.test.ts`: "sends back with a comment, which the writer sees; resubmitting replaces a pending request" |
| Submitting what can't be reviewed, or by someone who may not | Refused (CONFLICT, FORBIDDEN) | `reviews.test.ts`: "refuses what cannot be reviewed" |
| The AI's changes going live unseen | They wait in the same queue | `reviews.test.ts`: "puts the AI's unreviewed changes in the same queue" |
| A plugin acting as itself using the review queue | `assertSignedIn` refuses the plugin role | `reviews.test.ts`: "a writer submits, a reviewer approves: the submitted version is published, by the reviewer" (a plugin's actor gets FORBIDDEN for the queue) |
| A release half published | One transaction; nothing goes live when one item fails | `releases.test.ts`: "publishes and unpublishes everything in it at once, with rebuilds and hooks after the commit", "publishes nothing when one item cannot go live, and says which and why"; e2e `releases.spec.ts`: "pages and an entry added to a release go live together" |
| An item with no publish permission going live in a release | Checked per item | `releases.test.ts`: "publishes nothing when one item cannot go live, and says which and why" (a custom role that may publish pages only) |
| The AI, MCP or a plugin managing releases | `releases.*` never for `ai`, MCP or plugins | `releases.test.ts`: "keeps an item in one open release, and refuses the ai role"; `shade/test/kernel/plugins/loader.test.ts`: "can never grant what stays with admins … the rest of MCP's forbidden list" |
| A scheduled release running with rights the team member lost | Runs as the scheduler with their rights then | `releases.test.ts`: "goes live at a set time through the scheduler, as the editor who scheduled it" |
| A later save taking a waiting version's data away (local styles) | `versionsAwaitingPublish` with the row locked; CONFLICT when a save came in between | `shade/test/features/publishing/server/waiting.test.ts`: "names the versions an open release, a pending schedule and a pending review hold, and none once they are done", "never keeps a version a save is replacing: …", "leaves out unpublishing: …" |
| A slow check holding a pooled connection and row locks, so publishes queue | Prechecks before the transaction; CONFLICT when the entry was saved meanwhile | `shade/test/features/entries/server/publish-checks.test.ts`: "runs before the publish's transaction, on the version being published, …", "lets the entry save while its precheck runs, then refuses with CONFLICT; …", "prechecks each item of a release before the release's transaction, …", "runs a due schedule's precheck after the schedules before it committed, never inside the schedules job's transaction" |
| A scheduled publish run twice by two replicas | One worker per due time, holding the schedule's Redis lease ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); each due one claimed before it runs | `shade/test/kernel/schedules/scheduler.test.ts`: "runs a schedule once per due time across workers", "skips a tick while the previous run goes on", "aborts a run whose lease is lost, and rolls its transaction back" |

## Consequences
- The website plugin's pages, a plugin's own collections and core's collections share one workflow; plugins build on
  `versionsAwaitingPublish` and `publishPrechecks` ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- The guide's entries and pages describe scheduling, reviews and releases.
- The AI changes screen stays, for the history of the AI's changes; reviewing them also happens on the Reviews screen
  (old 0037).
- The scheduler accepts a release as a target; the publish services run inside a release's transaction and hold back
  their rebuild requests and hooks until it commits.

## Revisit when
- A client needs reviewer emails, release rollback, or releases of media, the theme or settings.
- A site needs an overview of everything scheduled.

## History
- 20 October 2026: written, consolidating the old records named above.
- 21 October 2026: accepted; paths and names follow naming pull requests 2 and 3
  ([0004](0004-the-code-and-the-api.md) point 18).
- 22 October 2026: the scheduled-publish schedule moved to the worker container role, on a Redis lease instead of
  Postgres's single-runner lock (point 10).
- 24 October 2026: the cited test titles follow naming pull request 9 (rebuild and build).
- 29 October 2026: a tree field's changes listed node by node in the version history, reviews and AI changes; the
  website editor publishes and shows versions from its own header (point 2; editor plan C8).
- 7 November 2026: versions compared on the server, and a json field's changes described by its check's plugin
  (point 2; step 6 of moving the website editor's engine out of core).
- 13 November 2026: statuses and paths checked against the code: the scheduled-publish schedule finds due work as the
  system and publishes as the person (point 9); cache purging points to 0017 point 11 (point 10); notify is not used
  for reviews (Not now).
- 17 November 2026: point 10's cache purging is built (0017 point 11), no longer "still to be built" (batch K2, mess review 7b).
- 19 November 2026: a page's own styles and animations go live with that page's publish, not the next publish of anything (point 2; 0013 point 6, batch WS-AI).
