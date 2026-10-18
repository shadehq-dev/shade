# 0025 — The plugin model: one form feature, analytics in core

**Status: Replaced in part by [0047](0047-site-as-a-frontend.md) (analytics in core)**

**Replaced in part by** [0047](0047-site-as-a-frontend.md) (point 5): analytics is the official plugin `analytics`, not a core service. The one form feature in core stands.

**Since then** (18 October 2026): `docs/plugins.md` → shade-docs (`content/3.developers/3.plugins.md`); appointments and commerce are installed plugins in their own repositories, not a catalog ([0044](0044-installed-plugins.md)).

## Context
Decision 0011 made plugins switchable and 0012 put foundation services in core. Two things were left open (known
issues, section 4):
- the form builder (core, decision 0012) and the contact form plugin did almost the same thing: a form on the site,
  spam checks, a notification email, and a list of what came in;
- analytics was called "a plugin candidate" without a decision.

In October 2026 Dimitri chose to merge the contact form into the form builder. Nothing was in production, so the
plugin is removed without migrating data.

## Decision
- **One form feature, in core.** The form builder gets what the contact form had: an inbox (new submissions marked
  and counted in the sidebar, read/unread, reply by email). A contact form is a form with name, email and message
  fields, placed with the Form block.
- **The contact form plugin is removed** from the catalog. Its tests of the generic plugin behaviour (the guided
  turn-off, uninstall and backups, the uninstall hook, notifying admins) now run on the appointments plugin, which
  is also the guide's example (docs/plugins.md).
- **Analytics stays a core foundation service** (decision 0012): it is small, privacy-friendly by construction and
  switched on on its own screen. It is not a plugin candidate.
- Plugins are for features a client switches on as a whole: appointments, the shop, and what comes next.

## Consequences
- An instance that had the contact form on would lose it: there is none in production. A later plugin removal
  would need a migration.
- The plugin catalog has two plugins (appointments, commerce).
