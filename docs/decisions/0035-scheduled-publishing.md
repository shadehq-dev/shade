# 0035 — Scheduled publishing

Roadmap step 14.1, the first part of the editorial workflow Dimitri chose in October 2026 ("publish on 1 December at
09:00, followed by a rebuild").

## Decision
- **Per page or entry, publish or unpublish at a time.** An editor who may publish it (`pages.publish`,
  `collections.<slug>.publish`) schedules it from the page editor or the entry editor. Entries only of collections
  with drafts (the others are live on save).
- **The time is the site's time zone** (Site settings, *Time zone*: Europe/Amsterdam by default), entered as a date
  and a time, stored as an instant. It must lie in the future, at most a year ahead.
- **One of each per item**: at most one pending publish and one pending unpublish per page or entry; scheduling again
  replaces the pending one. Publish and unpublish together make a "live from … until …".
- **What is published is the latest version at that moment**, as with *Publish* now. Editing after scheduling is
  allowed and goes live with it; the editor sees the schedule in the editor.
- **It runs as the editor who scheduled it**, with their permissions at that moment: an editor who was deactivated or
  lost the permission makes it fail, visibly, instead of publishing with rights they no longer have. The publish
  is audited as theirs, with a note that it was scheduled.
- **A core job checks every minute** (the jobs' single-runner lock, admin role), so a schedule runs within about a
  minute of its time. Publishing requests the rebuild, as usual (the deploy debounce applies).
- **Pending, done, failed or canceled** stay visible next to the item; a failed one names the reason (for example
  required fields left empty). A schedule whose page or entry was deleted is canceled when its time comes.

## Not now
- An overview of everything scheduled across the site (the API lists it; a screen comes with releases, 14.4).
- Scheduling a specific older version.

## Consequences
- New table `scheduled_publications`, a core job, routes under `/api/schedules`.
- The guide's pages and entries pages describe scheduling.
