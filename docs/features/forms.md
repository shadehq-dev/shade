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
- Place a form on a page with the **Form** block, with an optional headline, intro and consent checkbox.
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
| Fields | Repeater, 1–30 rows, button "Add field". Per row: **Label** (required, max 120), **Type**, **Required** (toggle), **Choices** (one per line, max 2000), **Help text** (max 200). |
| Button label | Required, max 40, default "Send". |
| Message after sending | Required, max 300, default "Thank you! We received your message." |
| Email submissions to | Addresses separated by commas, max 1000. Empty: submissions are only kept in the admin. Not translatable. |

Field types offered: Short text, Long text, Email address, Phone number, Number, Date, Choice, Checkbox.

**Form submissions** (sidebar, inbox icon, `/form-submissions`; shown with `collections.forms.read`).
- A **Form** selector at the top (`?form=<id>` in the address); the first form is chosen by default.
- A table: **Sent** (date and time) and one column per field label, 25 rows per page with paging.
- **Download CSV** (top right, when there are submissions).
- A delete button per row ("Delete this submission"), with a confirmation: "It is removed for good, for example
  when someone asks for their data to be erased." Shown only with `collections.forms.delete`.
- Empty states: "No forms yet. Build one under Forms, then put it on a page with the Form block." and "Nothing
  sent through this form yet."

**Form block** (in the page editor, category *form*). Settings: **Form** (pick an entry from Forms, required),
**Headline** (max 120), **Intro** (max 400), **Consent checkbox label** (empty = no checkbox). Variants
**Stacked** (default) and **Card**. The fields, button and message are edited on the form itself, not on the block.

The admin texts are in English and Dutch.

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
  Also stored: the page id the block sent, the time, and a keyed hash of the IP (never the IP itself). Each
  submission writes an audit entry `forms.submit` (see [audit](audit.md)).
- **Email.** When the form has valid notify addresses (invalid ones are dropped silently), the submission is
  emailed after it is stored: subject "`<form name>` via `<site name>`", one block per field, reply-to the first
  filled-in email field. A failure (including email not set up) is logged on the server and never shown to the
  visitor; the submission is kept. See [email](email.md).
- **CSV.** All submissions of the form, oldest first, UTF-8 with BOM (for spreadsheets), comma-separated. Columns:
  "Sent" plus every label that ever appeared, matched by label. Values starting with `= + - @`, tab or CR are
  prefixed with `'` so spreadsheets do not run them as formulas.
- **Consent checkbox.** Required in the browser; the browser sends the checkbox's text when it is ticked, and it is kept with the submission with the time (`consent`: `{ text, at }`), shown in a *Consent* column on Form submissions.
- **Personal data and retention.** Submissions are deleted automatically after a year (at least 30 days; admins
  can change it, see [Data retention](retention.md)), or earlier by an editor one by one. There is no bulk delete,
  and deleting a form does not delete its submissions.
- **Languages.** Form texts (name, labels, choices, help, button, message) are translatable; the notify field is
  not. The site renders the form in the page's language; the block's own messages are Dutch or English, English
  for other languages. A choice is accepted from the default language or any translation of the form, and stored
  as the default language's choice at the same position (as sent when a translation has more choices), so the
  submissions screen and the email show one language.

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
- Audit actions: `forms.submit`, `collections.forms.delete` (target `form-submission`).

## Tests

- `shade/features/forms/server/forms.test.ts` (Postgres): a valid submission is stored with labels, extra keys
  ignored, IP hashed, email sent with reply-to; missing and invalid values are refused per field; unpublished forms
  give NOT_FOUND; honeypot and fast submissions store nothing; editors list, export (header, formula defusing) and
  delete; `ai` is refused.
- `e2e/tests/forms.spec.ts` (Playwright, admin): builds and publishes a form via the API, submits, reads the row on
  Form submissions, checks the CSV link and content, deletes the submission.
- `e2e/site-tests/site.spec.ts`, "a visitor sends a form from the form builder": fills in a Dutch form on the
  built site (text, number, choice), sees the success message, and finds the submission through the admin API.

## Open points

- **Overlap with the contact form plugin** (`shade/plugins/contact-form`). Both exist today and solve the same
  basic need; this duplication is known and may be resolved.

  | | Form builder (this page) | Contact form plugin |
  | --- | --- | --- |
  | Where | Core feature, always on | Plugin, switched on in the catalog ([plugins](../plugins.md)) |
  | Fields | Editor-defined, 8 types, 1–30 fields | Fixed: name, email, message |
  | Texts | On the form entry, with drafts, publishing and translations | Button and success message on the block |
  | Recipients | Per form ("Email submissions to") | One list in the plugin's settings |
  | Visitor route | `POST /api/visitor/forms/:id/submit` | `POST /api/visitor/contact-form/submit` |
  | Spam protection | Honeypot, 3 s fill time, 5 per IP per 10 min, IP hash | Same |
  | Admin | Form submissions: per form, CSV download, delete | Inbox: read/unread, unread badge in the sidebar |
  | Delete / export | Delete one; CSV | No delete or CSV in its routes (plugin-level export when uninstalling) |
  | MCP | None | `contact_form_list_submissions` (admin-only) |
  | Table | `form_submissions` | `contact_form_submissions` |

- **Translated choices are matched by position.** A translation with its choices in another order than the default
  language stores the wrong default choice; the choices of one field should be translated line by line.
- **No bulk delete.** Submissions of a deleted form stay in the table (until their retention period ends) but can
  no longer be reached in the admin (the selector lists existing forms only).
- **Form selector limit.** The Form submissions screen loads at most 100 forms.
- **No read state or count.** Unlike the contact form inbox, there is no unread marker or sidebar badge.
- **Consent is not checked on the server**: the service doesn't know which Form block a submission came from, so a
  submission without consent is still stored (without a consent record).
- **`pageId` is not checked.** It is taken from the request as any valid id and not shown in the admin.
- Unverified: whether the Form block's relation picker hides unpublished forms (the site renders nothing for them).
