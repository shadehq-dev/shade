# 0026 — Retention: personal data is deleted after a period

**Status: Accepted, amended by [0047](0047-site-as-a-frontend.md), [0054](0054-error-log-and-security-alerts.md)**

**Amended by** [0047](0047-site-as-a-frontend.md) (the analytics kinds become the analytics plugin's, `analytics.visitors` and `analytics.counts`) and [0054](0054-error-log-and-security-alerts.md) (the error log: 30 days, at least 7; the audit log's row also covers failed sign-ins).

## Context
Nothing SHADE kept was ever deleted: the email log, the audit log, form submissions, contact messages,
appointments, orders, and analytics hashes from days without hits (known issue 2.6). The GDPR asks for personal
data to be kept no longer than needed, and Dutch law asks for bookkeeping records (orders) to be kept seven years.

In October 2026 Dimitri chose fixed defaults that an admin can change.

## Decision
- **One period per kind of data**, in days, with a default and a minimum:

  | Kind | Default | Minimum | Counted from |
  | --- | --- | --- | --- |
  | Email log | 90 | 7 | sending |
  | Form submissions | 365 | 30 | sending |
  | Audit log | 730 | 180 | the entry |
  | Appointments (plugin) | 365 | 1 | the end of the appointment |
  | Orders (plugin) | 2557 (7 years) | 2557 | the order; lines and reservations go with it |
  | Analytics: recognising a visitor | 1 (fixed) | — | the day |

- **Admins change the periods** in **Settings → Data retention** (`settings.update`); never below the minimum.
  The change is audited.
- **Core and plugins register their kinds** (`registerRetention`; a plugin's manifest has a `retention` field,
  keys prefixed with the plugin name). A plugin's kinds apply also while it is switched off, because switching
  off keeps the data.
- **A core job** (`retention.purge`) runs hourly on the API's admin role, with the same single-runner lock as
  plugin jobs. Each kind is deleted in its own transaction, and one that fails doesn't stop the others. Each
  clean-up that deleted something leaves an audit entry with the count, never the data.
- Plain deletion, no anonymisation: the counts in the audit log are enough to show it happened.

## Consequences
- An instance that upgrades deletes old data within the hour after start. That is the point, but the release
  notes should say so.
- Payment records (core `payments`), page versions, analytics counts and plugin uninstall backups are not
  covered yet: payments hold no customer details, and the others are listed as open points.
- Per-person export and deletion (known issue 2.7) is a separate piece of work.

## Update (October 2026): more kinds, a preview and cleaning up by hand

Section 5 of the known issues found data without a period. Decided with Dimitri (2026-10-12):

- **Analytics counts** (`analytics`): the daily page views and referrers hold no visitor, but grow by a row per page
  per day. Default two years, at least 90 days.
- **Backups of uninstalled plugins** (`plugin-backups`): 90 days, enough to change your mind. They are found by the
  personal data search but kept whole, since a backup also holds other people's data.
- **Unpaid orders and payments** (`commerce.unpaid-orders`, `unpaid-payments`): an order or payment that was never paid
  is no bookkeeping record, so it does not need seven years. 90 days by default, at least 30. Paid ones keep the
  seven years (`payments`, like `commerce.orders`).
- **Request protection** (`request-protection`, fixed at a day): rate-limit counters and stored checkout answers
  are only needed for minutes.
- Admins can see what the next clean-up deletes (every kind's purge run in a transaction that is rolled back), and
  run it at once.
