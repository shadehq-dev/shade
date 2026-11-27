# Time rules

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

The business layer's time rules (decision 0002 point 21.4, batch E1): when something is open, as a plugin's named
rules in the site's time zone (the site setting `timeZone`, Europe/Amsterdam by default; times are handled with
`Intl` alone, no date library, decision 0013 point 5). What the plugin SDK's time rules in the docs' [background and
services](https://docs.shadehq.dev/developers/plugins/background-and-services) page are made of. Replaced, with holds,
core's calendars (decision 0002 point 22).

## Code

- Rules, browser-safe: `shared/time-rules.ts`.
  - `TimeRules`: `week`, seven days of at most four `OpeningPeriod`s (`09:00`–`17:00`, no overlaps on a day), and
    at most 366 `exceptions` (`TimeException`): `kind` `closed` (the whole day, no periods) or `open` (at its own
    periods instead of the week's), from `date`, `every` (`RECURRENCES`: `once`, or with `until` each day of a range;
    `week`; `month` on that day, skipped in months without it; `month-weekday`, the same weekday in the same week of the
    month; `year`, 29 February only in leap years), until `until`, and a `note`.
  - `appliesOn(exception, date)`; `periodsOn(rules, date)`: a dated exception decides over a recurring one, a closing
    over an opening, openings on one date join, otherwise the week's;
  - `openIntervals(rules, from, to, timeZone)`: each local date's periods as instants (`zonedInstant`, so clock changes
    come out right), cut to `[from, to)`, touching ones joined; at most `MAX_INTERVAL_DAYS` (400) days, else it throws.
    `isOpen(rules, at, timeZone)`; `closedRules()`; `withoutPast(rules, today)` drops exceptions that are over.
- Table: `server/time-rules.sql.ts`, `time_rules`: `owner` (the plugin), `key` (unique per owner: `default`,
  `location:<id>`), `rules` (jsonb), `updated_at`.
- Service: `server/time-rules.ts`, each only for the context SHADE made for a plugin, on its own rules; no permission
  check (the plugin checks its own first):
  - `ensureTimeRules(ctx, key)`: made closed the first time; `findTimeRules(ctx, key)`: null when there are none;
  - `saveTimeRules(ctx, key, input)`: VALIDATION for rules that can't hold, exceptions that are over dropped, with
    `baseUpdatedAt` (null: none were stored) a save over a newer one is CONFLICT `common.errors.changedMeanwhile`;
    audited as `time-rules.update`;
  - `deleteTimeRules(ctx, key)`; a removed plugin's rules are backed up and forgotten (`time-rules`).
  - Each answer is `TimeRulesRecord`: `key`, `rules`, the site's `timeZone`, `updatedAt`.
- Admin: `admin/components/OpeningHoursField.vue` (`v-model` on the rules, `timeZone`, `disabled`), auto-imported into
  the admin by `apps/admin/modules/shade-features.ts`; texts under `timeRules.*` in `admin/locales`.
- SDK (experimental): the shared names in `shade/plugin-sdk/shared.ts` (and so the server and site entries),
  `ensureTimeRules`, `findTimeRules`, `saveTimeRules`, `deleteTimeRules`, `SaveTimeRulesInput` and `TimeRulesRecord`
  in `shade/plugin-sdk/server.ts`.
- First user: the appointments plugin (`server/calendar.ts`): the business's opening hours and a location's own.

## Tests

- `shade/test/business/time-rules/shared/time-rules.test.ts` (unit): the week, every recurrence and its end, which
  exception decides, both clock changes' moments, cutting and joining intervals, refusing rules that can't hold and
  dropping exceptions that are over.
- `shade/test/business/time-rules/server/time-rules.test.ts` (Postgres): made closed once, found only when they exist,
  saved and audited, a save over a newer one refused, each plugin its own.
- `shade/test/contract/plugin-owned-data.test.ts`: backed up and forgotten on uninstall.
- The appointments plugin's `test/server/service.test.ts`: opening hours with their exceptions, saved over a newer
  one refused.
