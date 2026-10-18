# 0038 — Releases

**Status: Accepted**

Roadmap step 14.4, chosen by Dimitri in October 2026: "changes across several pages that go live together, at a set
time or with one click."

## Decision
- **A release is a named list of pages and entries** ("Spring campaign"), each to be **published** or
  **unpublished**. Editors prepare the content as usual and add it to a release from the editor (**Add to
  release**) or remove it on the release's screen. A page or entry is in at most one open release.
- **What goes live is the version saved when it was added** (amended October 2026, with 0035; first: the latest
  version at that moment). Edits made after adding are not part of it: the release marks the item "edited since",
  and adding it again takes the newer version.
- **All or nothing.** Publishing a release publishes and unpublishes every item in one database transaction. When
  one item cannot go live (required fields empty, missing alt text, no permission, deleted), nothing goes live and
  the release lists which items failed and why. Deploys and plugin hooks run once, after the commit.
- **Now or at a set time.** **Publish now**, or a time in the site's time zone through the scheduler of 0035 (a
  schedule whose target is the release). A scheduled release runs as the editor who scheduled it, with their
  permissions then; when it fails, the release stays open with the reason.
- **Permissions.** New core actions `releases.read` and `releases.manage` (admins and editors; never the ai role,
  never over MCP). Publishing also needs the publish permission of every item, checked per item: a custom role that
  may publish only posts cannot publish a release with a page in it.
- **Audit**: `releases.create`, `releases.update`, `releases.delete`, `releases.add`, `releases.remove`,
  `releases.publish`, and each item's own publish entry, noted with the release's name.

## Not now
- Reverting a whole release in one step (each page and entry keeps its history and can be rolled back).
- Releases of media, the theme or settings.

## Consequences
- New tables `releases` and `release_items`; routes under `/api/releases`; the scheduler accepts a release as target.
- The publish services run inside the release's transaction (nested transactions become savepoints); the release
  holds back their deploy requests and hooks until it commits.
