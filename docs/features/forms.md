# Forms (the form builder)

Editors build their own forms (a sign-up, a quote request, a registration) without a developer: a list of fields,
a button and a thank-you message. The **Form** block puts a form on a page. What visitors send is stored in the
CMS, shown under **Form submissions**, and optionally emailed. The form builder is one of the foundation services
of decision [0012](../decisions/0012-foundation-services.md).

## What users can do

**Editors and admins**
- Build a form in the **Forms** collection: a name, 1 to 30 fields, a button label, a message after sending, and
  the addresses submissions are emailed to.
- Choose per field: label, type, required or not, choices (for a choice field) and help text.
- Save drafts and publish, like any collection entry (see [collections](collections.md) and
  [versions](versions.md)). Only the published version is shown and accepted.
- Translate the form's texts into the site's other languages (see [languages](languages.md)).
- Place a form on a page with the **Form** block, with an optional headline and intro.
- Read a form's submissions, newest first, download them all as CSV, and delete a single submission (for example
  when someone asks for their data to be erased).

**Visitors**
- Fill in and send the form on the site. They see a confirmation message, or an error message in the page's
  language (Dutch or English).

## Who may do it

The `forms` collection has no `access` setting, so the usual collection defaults apply
(`shade/platform/permissions.ts`, `registerCollectionActions`).

| Action | Permission | Roles |
| --- | --- | --- |
| Build, edit, publish, delete forms | `collections.forms.create` / `.update` / `.publish` / `.delete` | admin, editor |
| Read submissions, download CSV | `collections.forms.read` | admin, editor |
| Delete a submission | `collections.forms.delete` | admin, editor |
| Send a form | none (public route, rate-limited) | anyone |

The `ai` role gets nothing: the collection has no `ai` option (default off), and the tests check that `ai` is
refused when listing submissions.

## In the admin

**Forms** (sidebar group *Content*, `/collections/forms`). The normal collection list and entry editor, with
columns name, status and last updated. The editor fields:

| Field | Notes |
| --- | --- |
| Name | Required, max 120. "For you; visitors do not see it." |
| Fields | Repeater, 1–30 rows, button "Add field". Per row: **Label** (required, max 120), **Type**, **Required** (toggle), **Choices** (one per line, max 2000; shown only for a *Choice*; translated line by line), **Help text** (max 200). |
| Button label | Required, max 40, default "Send". |
| Message after sending | Required, max 300, default "Thank you! We received your message." |
| Consent checkbox | Max 300. Empty: no checkbox. Otherwise visitors must tick it to send the form (decision 9). Translatable. |
| Email submissions to | Addresses separated by commas, max 1000. Empty: submissions are only kept in the admin. Not translatable. |

Field types offered: Short text, Long text, Email address, Phone number, Number, Date, Choice, Checkbox.

**Form submissions** (sidebar, inbox icon, `/form-submissions`; shown with `collections.forms.read`).
- A **Form** selector at the top (`?form=<id>` in the address): every form with its number of new submissions, and
  forms deleted since that still have submissions ("Deleted form (3 submissions)", decision 8). The first is chosen
  by default. (`GET /api/forms/submission-forms`.)
- A table: **Sent** (date and time), **Sent from** (the page, while it exists) and one column per field label, 25
  rows per page with paging.
- **Download CSV** (top right, when there are submissions), and **Delete all** (with `collections.forms.delete`,
  after a confirmation; `DELETE /api/forms/:id/submissions`, audited with the count), for example for a deleted
  form's submissions.
- A delete button per row ("Delete this submission"), with a confirmation: "It is removed for good, for example
  when someone asks for their data to be erased." Shown only with `collections.forms.delete`.
- Empty states: "No forms yet. Build one under Forms, then put it on a page with the Form block." and "Nothing
  sent through this form yet."

**Form block** (in the page editor, category *form*). Settings: **Form** (pick an entry from Forms, required),
**Headline** (max 120), **Intro** (max 400). Variants **Stacked** (default) and **Card**. The fields, button,
message and consent checkbox are edited on the form itself, not on the block. The **Form** picker also lists draft
forms ("{title} (draft)"); a draft form renders nothing on the site until it is published.

The admin texts are in English and Dutch.

**The inbox** (decision 0025: the contact form plugin merged into the form builder). New submissions are marked
*New* until read; *New only* shows just those; the sidebar's *Form submissions* shows how many are new over every
form. Each row has *Reply by email* (a mail to the first answer that is an address, subject "Re: <form>", which
also marks it read) and *Mark as read* / *Mark as unread*. Routes: `PUT /api/forms/:id/submissions/:sid/read`
(`{ read }`) and `GET /api/forms/submissions/unread-count`; `form_submissions.read` (migration
`0025_form_submission_read.sql`). Marking needs `collections.forms.read` and is not audited. A contact form is a
form with name, email and message fields, placed with the Form block.

## On the website

- At build time the site collects the forms used by Form blocks on a page and fetches them in the page's language
  through the read API (`resolveForms` in `apps/site/src/lib/shade.ts`). The notify addresses are not in the
  public API. A form that is not published renders nothing; in preview the block shows a hint to choose a
  published form.
- The block renders a label for every field, a `*` for required ones, help text, a hidden honeypot field
  ("Website"), the optional consent checkbox and the button. Choice fields get a "Choose…" first option.
  Email and phone fields have autocomplete hints; numbers use a decimal keyboard.
- A small script checks the fields in the browser, then posts JSON to
  `<visitor API>/api/visitor/forms/<id>/submit` (address from the `shade-visitor-api` meta tag) with the values,
  the honeypot, the time the form was open and the page id. The result shows in a live region: the form's
  message after sending, or "too many attempts" (HTTP 429), "check the fields", or "try again later" (network
  failure). The form is cleared after success.
- The block styles itself with theme CSS variables only (see [theme](theme.md)).

## Rules and limits

- **Only published forms.** A draft or unknown form id gives NOT_FOUND. The service reads the published version.
- **Only the form's fields.** Values are matched by position (`f0`, `f1`…, because repeater rows get new ids with
  every version). Any other key a visitor sends is ignored. Max 64-character keys, values up to 10,000 characters.
- **Per type** (`checkValue` in `shade/features/forms/server/forms.ts`):
  - Short text ≤ 500, Long text ≤ 10,000 characters.
  - Email address: a valid address, ≤ 254.
  - Phone number: digits, spaces and `( ) . / -`, optionally starting with `+`, 5–30 characters.
  - Number: ≤ 30 characters and a finite number (a decimal comma is accepted).
  - Date: an ISO date (`YYYY-MM-DD`).
  - Choice: one of the form's choices exactly.
  - Checkbox: stored as `yes` when ticked; a required checkbox must be ticked.
  - Empty required fields give "Required". All problems are returned together as one VALIDATION error.
- **Bots.** A filled honeypot, or less than 3 seconds between page load and submit, returns success but stores
  nothing. The route allows 5 submissions per IP per 10 minutes (`forms.submit`, see [protection](protection.md)).
- **Stored.** Each submission keeps `{ id, label, value }` per field in the form's order, so it still reads right
  after the form changes. Labels are stored as the published version reads them (see Open points on languages).
  Also stored: the page it came from (only when the id the block sent is a published page), the time, and a keyed
  hash of the IP (never the IP itself). Each
  submission writes an audit entry `forms.submit` (see [audit](audit.md)).
- **Email.** When the form has valid notify addresses (invalid ones are dropped silently), the submission is
  emailed after it is stored: subject "`<form name>` via `<site name>`", one block per field, reply-to the first
  filled-in email field. A failure (including email not set up) is logged on the server and never shown to the
  visitor; the submission is kept. See [email](email.md).
- **CSV.** All submissions of the form, oldest first, UTF-8 with BOM (for spreadsheets), comma-separated. Columns:
  "Sent" plus every label that ever appeared, matched by label. Values starting with `= + - @`, tab or CR are
  prefixed with `'` so spreadsheets do not run them as formulas.
- **Consent checkbox** (a setting of the form, decision 9). A form with one refuses a submission without it
  (VALIDATION on `consent`): the text sent must be the form's own, in one of its languages, and that text is kept
  with the time (`consent`: `{ text, at }`), shown in a *Consent* column on Form submissions. A form without one
  keeps nothing, whatever is sent. The form's column `consent` came with migration `0027_form_consent.sql`.
- **Personal data and retention.** Submissions are deleted automatically after a year (at least 30 days; admins
  can change it, see [Data retention](retention.md)), or earlier by an editor: one by one, or all of a form at once.
  Deleting a form keeps its submissions; they stay listed under the deleted form until then.
- **Languages.** Form texts (name, labels, choices, help, button, message) are translatable; the notify field is
  not. The site renders the form in the page's language; the block's own messages are Dutch or English, English
  for other languages. A choice is accepted from the default language or any translation of the form, and stored
  as the default language's choice at the same position, so the submissions screen and the email show one language.
  To keep the positions right, choices are translated line by line (decision 7): in another language each Dutch
  choice gets an input of its own, and a translation with another number of choices is refused (the textarea's
  `lines` option, checked by `lineCountIssues`).

## For developers

- `shade/features/entries/shared/builtin/forms.ts`: the `forms` collection (fields, `publicApi` without `notify`).
- `shade/features/forms/shared/forms.ts`: `FormFieldType`, `PublicForm`, `FormSubmitInput`, `FormSubmission`,
  `FormSubmissionQuery`, `toPublicForm` (position-based field ids).
- `shade/features/forms/server/forms.ts`: `submitForm` (public), `listFormSubmissions`, `exportFormSubmissions`,
  `deleteFormSubmission`. Reads forms through `uncheckedEntries`; email through `sendEmail(…, 'forms')`.
- `shade/features/forms/server/forms.sql.ts`: table `form_submissions` (`form_id`, `answers` jsonb, `page_id`,
  `ip_hash`, `created_at`; index on form + created). No foreign key to the form.
- `shade/features/forms/admin/pages/form-submissions.vue` and `admin/locales/{en,nl}.json`; sidebar entry in
  `apps/admin/app/layouts/default.vue`.
- `shade/blocks/definitions/form.ts` and `shade/blocks/astro/blocks/Form.astro`; `RenderContext.forms` in
  `shade/blocks/render.ts`; `resolveForms` in `apps/site/src/lib/shade.ts`.
- API routes:
  - `POST /api/visitor/forms/:id/submit` (public, rate limit 5 per 10 min per IP), in `apps/admin/server/app/app.ts`.
  - `GET /api/forms/:id/submissions`, `GET /api/forms/:id/submissions.csv`,
    `DELETE /api/forms/:id/submissions/:submission`, in `apps/admin/server/app/routes/admin/forms.ts`.
  - Building forms uses the generic collection routes (`/api/collections/forms…`), see [collections](collections.md).
- Audit actions: `forms.submit`, `forms.submissions.delete` (target `form-submission`, or `form` for all of a form's).

## Tests

- `shade/features/forms/server/forms.test.ts` (Postgres): a valid submission is stored with labels, extra keys
  ignored, IP hashed, email sent with reply-to; missing and invalid values are refused per field; unpublished forms
  give NOT_FOUND; honeypot and fast submissions store nothing; editors list, export (header, formula defusing) and
  delete; `ai` is refused.
- `e2e/tests/forms.spec.ts` (Playwright, admin): builds and publishes a form via the API, submits, reads the row on
  Form submissions, checks the CSV link and content, deletes the submission.
- `e2e/site-tests/site.spec.ts`, "a visitor sends a form from the form builder": fills in a Dutch form on the
  built site (text, number, choice), sees the success message, and finds the submission through the admin API.
- `forms.test.ts` also: consent required by a form that asks for it, and kept as the form's own text; the page
  kept only when published, with its title; a deleted form's submissions listed and deleted all at once; choices
  translated with another number of lines refused.
- `e2e/tests/languages.spec.ts`: "translates the choices of a form line by line".

## Open points

None known.
