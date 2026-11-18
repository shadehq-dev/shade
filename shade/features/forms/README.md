# Forms (the form builder)

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Forms (the form builder)](https://docs.shadehq.dev/guide/services/forms) in the docs is made of in the code, and its tests.

## Code

- `shade/features/entries/shared/builtin/forms.ts`: the `forms` collection (fields, `publicApi` without `notify`).
- `shade/features/forms/shared/forms.ts`: `FormFieldType`, `PublishedForm`, `FormSubmitInput`, `FormSubmission`,
  `FormSubmissionQuery`, `toPublicForm` (position-based field ids).
- `shade/features/forms/server/forms.ts`: `submitForm` (public), `listFormSubmissions`, `exportFormSubmissions`,
  `deleteFormSubmission`. Reads forms through `uncheckedEntries`; email through `sendEmail(…, { source: 'forms' })`.
- `shade/features/forms/server/forms.sql.ts`: table `form_submissions` (`form_id`, `answers` jsonb, `page_id`,
  `ip_hash`, `created_at`; index on form + created). No foreign key to the form.
- `shade/features/forms/admin/pages/form-submissions.vue` and `admin/locales/{en,nl}.json`; sidebar entry and its
  unread count in `admin/nav.ts`. The *Plugins* card and column (`forms.submissions.plugins.*`).
- Form submissions for plugins (decision 0010):
  - `shade/features/forms/server/manifest.ts`: the manifest's `forms: { onSubmission(ctx, submission) }`,
    checked (a function), registered per plugin, and listed on the install consent as the `forms` capability
    (`onSubmission`; registered from this file, trusted plugins only, never optional); a package built before has it
    as the ability `formSubmissions: ['onSubmission']`.
    Loaded by `shade/exports/manifest-parts.ts`.
  - Each try records its outcome through `shade/kernel/deliveries.ts` (`settleDelivery(db, table, key, set, { status?, attempts? })`: a try settles its delivery only while the row is still in the claim it made, `sending` and its `attempts`; true or false), so a try cut off and claimed again that finishes late changes nothing. Tested on its own in `shade/test/kernel/deliveries.test.ts`.
  - A queued delivery whose plugin handler met an outside service's open breaker (decision 0019 point 13, `openBreakerIn`) goes
    back to `queued` with its try not counted, and its job waits; nothing goes to the error log.
  - `shade/features/forms/server/deliveries.ts`: `registerSubmissionHandler`, `listFormPlugins`
    (`collections.forms.read`), `connectFormPlugin` and `disconnectFormPlugin` (`plugins.manage`: admins only,
    audited `forms.connect` / `forms.disconnect`; a plugin without a handler is VALIDATION; disconnecting also removes
    the plugin's deliveries of that form that did not get through, so nothing waiting for a retry reaches it),
    `queueDeliveries` (called by `submitForm` in the submission's transaction: a `queued` row and a job of the
    `forms.deliver` queue per connected plugin; `submitForm` wakes the worker after the commit, `announceJobs`),
    `formDeliveries` (the queue, decision 0010 point 19: each try claims the delivery, `queued` → `sending` with a
    conditional update, so a job given twice delivers once, and runs the handler as `asPlugin`; a failed try goes back
    to `queued`, the last to `failed`; it sends nothing when the plugin is no longer connected to the form, and throws,
    so the queue tries later, when it finds the delivery still `sending` and not yet past its time), `FORM_DELIVERY_RETRIES` (4 after the first try) and `FORM_DELIVERY_BACKOFF_MS`
    (1 minute, then 2, 4 and 8), `SUBMISSION_HANDLER_TIMEOUT_MS` (10 s per try; longer is a failed try, "The plugin
    did not answer within 10 seconds"), `resendFormSubmission` (`plugins.manage`; only a failed delivery, claimed
    `failed` → `sending` before the handler runs: NOT_FOUND when nothing was ever sent to the plugin, CONFLICT when it
    was delivered, is being sent or waits for its next try; audited `forms.resend` with `delivered`),
    `forgetFormPlugin` (registered with `registerPluginOwnedData`: uninstalling a plugin removes its connections and
    its deliveries that did not get through, in the uninstall's transaction), `failedDeliveriesOf` (also through
    the front door: the plugin's health counts them) and `deliveriesOf` (the `deliveries` of `FormSubmission`; a
    `sending` row a minute past the timeout was cut off and shows as `failed`: a Send again has no job behind it, so the
    screen offers Send again, which claims it). Only the last
    try's error is recorded in the error log (`recordError`, source `hook`, scope `forms.onSubmission`).
  - Tables in `forms.sql.ts`: `form_plugin_connections` (`form_id` → `forms` on delete cascade, `plugin`,
    `connected_at`) and `form_submission_deliveries` (`submission_id` → `form_submissions` on delete cascade,
    `plugin`, `status` `queued`/`sending`/`delivered`/`failed`, `attempts` (tries so far), `at`); migration
    `0004_forms_plugin_connections`. The foreign key to entries' `forms` table is allowed: the entries part lists `forms` as
    `referenceable`, so the database keeps the reference whole ([0004](../../../docs/decisions/0004-the-code-and-the-api.md)
    point 20.2).
  - `shared/forms.ts`: `PluginFormSubmission` (what the handler gets: `id`, `formId`, `formTitle`, `fields`
    with `id`, `label`, `value`, `pageId`, `consent`, `createdAt`; exported by the plugin SDK),
    `FormPlugins`, `FormPluginInput`.
  - The fixture `shade/test/testing/fixtures/plugins/lead-probe`: receives submissions, fails one whose first answer is
    `fail-once` the first time. The browser tests install it.
- On pages, the website plugin's (core uses none of the website editor's packages): a client island's `sendForm`
  action (in `@shadestack/tree`, checked by the website plugin against the published form, which it reads with
  `findPublishedForms(db, ids)`; `@shadestack/render`'s island runtime posts it, a radio group's checked button as its field's
  value); the website plugin's Form starter component (`server/starters/library.ts`: a `radio` field is a `fieldset` with
  its label as the `legend` and a `label` around each `input type="radio"`, the first one `required`). The Form block
  went with the blocks (editor plan C9).
- A field's type: `FormFieldType`, the `forms` collection's **Type** options and the `forms_fields_type_check`
  constraint. `checkValue` checks a `select` and a `radio` alike
  (`defaultChoice`). The answers are stored as text with their label, so the submissions screen, the CSV export, the
  email and the plugins' `PluginFormSubmission` need no case per type. **Choices** shows for both kinds of choice
  through `showIf: { field: 'type', in: ['select', 'radio'] }` (`fields/base.ts`, `fieldShown`).
- API routes:
  - `POST /api/v1/user/forms/:id/submit` (public, rate limit 5 per 10 min per IP), in `apps/api/src/routes/user.ts` (`http/controllers/forms.ts`).
  - `GET /api/forms/:id/submissions`, `GET /api/forms/:id/submissions.csv`,
    `DELETE /api/forms/:id/submissions/:submission`, in `apps/api/src/http/controllers/forms.ts`. The CSV is a bulk
    export: session only, never a token (the `personal` group of `routes/api.ts`, decision 0006 point 12).
  - `GET /api/forms/:id/plugins`, `POST /api/forms/:id/plugins` (`{ plugin }`), `DELETE /api/forms/:id/plugins/:plugin`
    and `POST /api/forms/:id/submissions/:submission/resend` (`{ plugin }`), the plugins of a form (decision 0010).
  - Building forms uses the generic collection routes (`/api/collections/forms…`), see
    [collections](https://docs.shadehq.dev/guide/content/collections).
- Audit actions: `forms.submit`, `forms.submissions.delete` (target `form-submission`, or `form` for all of a form's),
  `forms.submissions.export` (target `form`, `meta.count`: the CSV of a form's submissions),
  `forms.connect` and `forms.disconnect` (target `form`, `meta.plugin`), `forms.resend` (target `form-submission`,
  `meta.plugin`, `meta.delivered`). Uninstalling a plugin records its forms in `plugins.uninstall`
  (`meta.formConnections`, `meta.failedDeliveries`).
- **Reading in pages** (decision 0003 point 11): `server/export.ts`, `formSubmissionsCsv` (the CSV, line by line, which `exportFormSubmissions` joins), and for an instance's export `formsWithSubmissions` and `exportedSubmissions` (an allow-list: no IP hash). No actor: the callers check. Tested in `shade/test/features/instance-export/server/export.test.ts`.

## The switch

Optional (`optional: true` in `feature.ts`): an admin switches it off under Settings, Features (decision 0004 point 20.5, `features/settings/server/features.ts`, `kernel/features.ts`). Off: `featureOn('forms')` heads the `/api/forms` group and the visitors' submit route, which answer 404; the queue `forms.deliver` carries `feature: 'forms'`, so deliveries to plugins wait in the outbox. The form submissions screen and sidebar entry are hidden. The form collection's entries and the tables stay. Tables and rows stay. Tested in `test/features/settings/server/features.test.ts` and `e2e/tests/features.spec.ts`. Paused (decision 0004 point 20.6, `features/plugin-manager/server/feature-health.ts`): after repeated failures SHADE pauses it; the same gates stop its background work, and `featureOn` answers UNAVAILABLE (503) instead of NOT_FOUND until an admin resumes it.

## Tests

- `shade/test/features/forms/server/email-watch.test.ts` (Postgres): a blocked address a form notifies names the form
  in the `email-suppressed` alert, however the list is written, past the first page of forms.
- Decision 0019 point 13: `shade/test/features/forms/server/deliveries.test.ts` (a delivery waits while the plugin meets an
  open breaker).

- `shade/test/features/forms/server/forms.test.ts` (Postgres): a valid submission is stored with labels, extra keys
  ignored, IP hashed, email sent with reply-to; missing and invalid values are refused per field; unpublished forms
  give NOT_FOUND; honeypot and fast submissions store nothing; editors list, export (header, formula defusing) and
  delete; `ai` is refused.
- `e2e/tests/forms.spec.ts` (Playwright, admin): builds and publishes a form via the API, submits, reads the row on
  Form submissions, checks the CSV link and content, deletes the submission.
- `site/e2e/site.spec.ts`, "a visitor sends a form from the form builder": fills in a Dutch form on the
  built site (text, number, choice), sees the success message, and finds the submission through the admin API.
- `forms.test.ts` also: consent required by a form that asks for it, and kept as the form's own text; the page
  kept only when published, with its title; a deleted form's submissions listed and deleted all at once; choices
  translated with another number of lines refused.
- `forms.test.ts`, "takes a radio field": a `radio` field's choices, required on the server, refused outside its
  choices, stored, emailed and exported as the chosen label.
- `e2e/tests/forms.spec.ts`, "shows a field only when it applies": **Choices** shows for both kinds of choice and
  hides for a checkbox (a `showIf` with `in`).
- `e2e/tests/languages.spec.ts`: "translates the choices of a form line by line".
- `deliveries.test.ts` also: a handler cut off and claimed again, finishing late, does not overwrite the second try's `delivered`.
- `shade/test/features/forms/server/deliveries.test.ts` (Postgres, decision 0010): a form not connected sends nothing;
  a connected one sends each submission once, as the plugin's own actor, with its fields, and the screen's list
  shows it; a failing handler keeps the submission, records the error and a failed delivery, and sending again works
  and is audited (failed again, then delivered); a plugin that is off receives nothing and can be sent it again;
  disconnecting stops delivery, also of a submission waiting for its next try, and a job already on its way sends
  nothing (and nothing is sent again to a plugin no longer connected); a Send again that was cut off shows as failed
  and can be sent again; a queued try that finds its delivery still being sent is tried later; a plugin without
  `forms.onSubmission` or unknown cannot be connected; a plugin acting as itself and someone who may only read
  submissions can neither connect, disconnect nor send again; connections go with the form, deliveries with the
  submission. Also: a failing delivery is tried again by itself (`queued`, nothing in the error log, not to be sent
  again meanwhile) and failed only after its last try, its error logged once (`runQueuedJobs` runs the outbox's jobs
  in the test, one try at a time); `submitForm` answers before any plugin runs, and with fake timers a last try that
  never answers is recorded as failed after the 10 s timeout, with its error; a submission from before the plugin was connected
  cannot be sent again (NOT_FOUND), nor one it received (CONFLICT); two resends at once deliver once (one waits on
  the other's handler, and two racing); uninstalled, installed and switched on again, the plugin is connected to no
  form and receives nothing, with the uninstall's audit counting what went; editors, also with a custom role that
  may change forms, see the connected plugins and can neither connect, disconnect nor send again.
- `packages.test.ts` (plugin-manager): `build` lists `formSubmissions`, a package without it in its signed list is
  left out, the consent lists it and an update that adds it asks again. `uses-words.test.ts`: its words in English
  and Dutch. `loader.test.ts`: an untrusted plugin may not have `forms`; `onSubmission` must be a function.
- `e2e/tests/forms.spec.ts`, "connects a plugin to a form, shows what it was sent, sends a failed one again, and
  disconnects it" (the `lead-probe` fixture): connect on the screen, a failed and a delivered submission, *Send to
  lead-probe again*, the error in the error log, `forms.connect` in the audit log, and nothing sent after
  disconnecting (it reloads until the background delivery is recorded). "shows an editor which plugins receive a
  form, and leaves connecting them and sending again to admins": an editor sees the connected plugin and the failed
  delivery, no *Disconnect*, *Choose a plugin* or *Send to … again*, the words saying only admins do it, and 403
  from the three routes.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The form builder is one of core's foundation services. The `forms` collection has no `access` setting, so the
  collection defaults apply (`registerCollectionActions` in `shade/kernel/permissions.ts`); the `ai` role gets nothing
  (the tests check `ai` is refused when listing submissions).
- Admin routes: Forms at `/collections/forms`; Form submissions at `/form-submissions` (sidebar, inbox icon, shown with
  `collections.forms.read`), the chosen form in `?form=<id>`; the form selector reads `GET
  /api/forms/submission-forms`; **Delete all** is `DELETE /api/forms/:id/submissions` (with `collections.forms.delete`,
  audited with the count). Editors are refused connecting, disconnecting and resending with 403.
- The inbox: `PUT /api/forms/:id/submissions/:sid/read` (`{ read }`) and `GET /api/forms/submissions/unread-count`;
  column `form_submissions.read`; marking needs `collections.forms.read` and is not audited.
- On pages: the client island (`sendForm`, editor plan C5c) names its controls after the form's fields by position
  (`f0`, `f1`…, because repeater rows get new ids with every version), the honeypot `website` and the `consent` box,
  checked when the page is saved against what the published form takes. It posts JSON to `<user
  API>/api/v1/user/forms/<id>/submit` (address from the `shade-user-api` meta tag) with the values, the honeypot, the
  time the form was open and the page id; its outcome is a text state (`sending`, then `sent`, `invalid`, `busy` (HTTP
  429) or `failed`). The Form starter component adds a component per form (`form-contact`); the old Form block went
  with the blocks (editor plan C9).
- `submitForm` rules: a draft or unknown form id gives NOT_FOUND; keys other than the form's are ignored; keys at most
  64 characters, values up to 10,000; Number must be finite; Date an ISO date; all problems returned together as one
  VALIDATION error; a missing consent is VALIDATION on `consent`. Each submission stores `{ id, label, value }` per
  field, the `page_id` only when it is a published page, and the IP as a key for submissions alone (`ip_hash`: `visitorKey`, purpose `forms.submissions`, `kernel/visitors.ts`). Consent is kept as
  `consent: { text, at }`; the form's consent text is its column `consent`. CSV is UTF-8 with BOM; values starting with
  `= + - @`, tab or CR are prefixed with `'`. Choices are translated line by line through the textarea's `lines`
  option, checked by `lineCountIssues`.
