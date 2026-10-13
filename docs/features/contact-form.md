# Contact form (plugin)

The contact form is a plugin: an admin switches it on in the plugin catalog. It adds a **Contact form** block for
pages. Visitors fill in their name, email address and a message. Each message is stored in an **Inbox** in the
admin and emailed to the addresses set in the plugin's settings. It is also the reference plugin: the example that
[docs/plugins.md](../plugins.md) uses to explain how plugins are built. For forms with your own fields, see the core
[form builder](forms.md).

## What users can do

Admins:
- Switch the plugin on and off on the Plugins screen (see [plugins](plugins.md)). It can only be switched on once
  [email](email.md) is set up and **Send messages to** holds a value.
- Set **Send messages to**: one or more email addresses that get an email for each new message.
- Export the plugin's data, and uninstall it with a backup (the general plugin turn-off flow, see below).

Editors (and admins):
- Add the **Contact form** block to a page and set its headline, intro, button label, message after sending, an
  optional consent checkbox and the variant (Stacked or Card).
- Read messages in the **Inbox**. Search them and show unread messages only. Opening a message marks it as read,
  and it can be marked unread again. **Reply** opens the mail program, addressed to the sender.
- See the number of unread messages as a badge on the **Inbox** entry in the sidebar.

Visitors:
- Send a message (name, email, message) from any page that has the block, and see the success message or a problem
  message in place, without the page reloading.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Read the inbox, search, unread count (sidebar badge) | `contact-form.submissions.read` | admin, editor |
| Mark a message read or unread | `contact-form.submissions.manage` | admin, editor |
| Switch on/off, settings, export, uninstall, backups | `plugins.manage` | admin |
| Add the block to a page | page permissions (`pages.update`, see [pages](pages.md)) | admin, editor, ai (drafts only) |
| Send a message | none (public route, `ctx.actor` is null) | visitors |

The editor grants are the plugin's defaults (`permissions.grants` in `plugin.ts`); admin gets every plugin action
automatically. The `ai` role gets neither plugin action: a test confirms `ai` is refused the list
(FORBIDDEN). Both plugin permissions only take effect while the plugin is on; when it is off its routes answer 404.

## In the admin

**Inbox** (sidebar entry "Inbox", inbox icon, route `/plugins/contact-form/inbox`). The entry is shown only while
the plugin is on and only to users with `contact-form.submissions.read`. Its badge shows the unread count (from
`GET /api/plugins/contact-form/submissions/unread-count`).

The screen has two panels:
- **Left: the list**, newest first, 30 per page with pagination. A search box ("Search messages…") matches name,
  email and message. A switch shows **Unread only**. Each row shows the name (bold, with a dot labelled "Unread",
  while it is unread), how long ago it arrived and the start of the message. With no messages: "No messages yet."
- **Right: the selected message**: the sender's name as the title, their email address (a `mailto:` link), the date
  and time, and the full message with line breaks kept. Buttons: **Mark unread** (only with the manage permission)
  and **Reply** (a `mailto:` link to the sender with the subject "Your message", in the admin's language). With
  nothing selected: "Select a message."
- Opening a message marks it read (for users with the manage permission). If the update fails, a toast "Could not
  update the message" appears.

There is no delete, export or reply-from-the-admin on this screen.

**Plugin settings** (on the Plugins screen, the plugin's card "Contact form"): one required field, **Send messages
to** (a text area, up to 1,000 characters), with the help text "One or more email addresses, separated by commas.
Each new message is emailed there; it is also kept in the inbox." While it is empty, or email is not set up, the
plugin "needs setup" and cannot be switched on. While the plugin is on, the field cannot be emptied.

The admin texts exist in English and Dutch (`admin/locales/{en,nl}.json`). The block's editor labels ("Headline",
"Intro", "Button label", "Message after sending", "Consent checkbox label") are plain English in the block
definition.

## On the website

The **Contact form** block (type `contact-form.form`, category form) renders:
- The optional headline and intro, then a form with **Name**, **Email** and **Message**. All three are required and
  marked with `*`. Maximum lengths are 120, 254 and 5,000 characters.
- The field labels and status texts follow the page's language: Dutch for `nl…` pages, English for every other
  language. The headline, intro, button label, success message and consent label are the editor's own text.
- An optional consent checkbox (shown only when **Consent checkbox label** is filled in). The browser requires it to
  be ticked and sends its text; the server refuses a message from that block without it (VALIDATION) and keeps
  the text and time with the message, shown under it in the inbox ("Consent given: …").
- Variants: **Stacked** (default) and **Card** (the form in a bordered surface). Styling uses theme CSS variables
  only (see [theme](theme.md)).

When the visitor clicks the button:
1. The browser checks the required fields. A small script then posts the form as JSON to
   `POST /api/visitor/contact-form/submit` on the visitor API, whose address comes from the page's
   `shade-visitor-api` meta tag. The post includes the page id, the block id and how long the form was open.
2. While it sends, the button is disabled and a status line shows "Sending…" / "Bezig met versturen…".
3. The status line (an `aria-live` region) then shows one of the following:
   - success: the block's **Message after sending**, and the form is cleared;
   - too many messages (HTTP 429): "You just sent a few messages. Please try again in a few minutes.";
   - any other error: "The message could not be sent. Check the fields and try again.";
   - no connection: "The message could not be sent. Please try again later."

Spam protection:
- **Honeypot**: a hidden "Website" field that people do not see and cannot tab to. Bots fill it in.
- **Minimum fill time**: a message sent less than 3 seconds after the page loaded counts as sent by a bot.
- In both cases the visitor still gets the success answer, but nothing is stored or sent. This way a bot is never
  told it was caught.
- **Rate limit**: 5 messages per IP address per 10 minutes. After that the route answers 429. Rate-limit counters
  are kept in the database under a keyed hash of the IP, not the IP itself.

When the plugin is off, the API no longer serves its blocks, so the form disappears from the site after the
rebuild. Its visitor route answers 404.

## Rules and limits

- **Input**: name 1–120 characters, email a valid address of up to 254 characters, message 1–5,000 characters (name
  and message are trimmed). Invalid input gets a VALIDATION error.
- **Page and form**: the page id and block id are only stored when that page's *published* version contains a
  contact form block with that id. Otherwise both are stored as empty, and the message is still accepted.
- **IP address**: only a keyed hash of the IP is stored (`ip_hash`, via the vault), never the raw address.
- **Audit**: each message records `contact-form.submit` (no actor, no message content). Marking read or unread
  records `contact-form.submissions.manage`. See [audit](audit.md).
- **Notification email**: sent after the message is saved, through the [email](email.md) service (`sendEmail`, source
  `contact-form`). It goes to every valid address in **Send messages to**. Addresses may be separated by commas,
  semicolons, spaces or new lines; invalid entries are skipped without a warning.
  - Subject: `New message from <name> via <site name>` (at most 200 characters; line breaks removed).
  - Reply-To: the visitor's address, so replying in the mail program answers the visitor.
  - Plain text: name, email, message, and a line pointing to the inbox. The text is English only.
  - If sending fails, the error is logged and the visitor still gets success; the message stays in the inbox.
- **Read state**: marking read stores who read it (`read_by`, empty for the system actor). Marking unread clears it.
- **Retention**: messages are deleted automatically after a year (at least 30 days; admins can change it, also
  while the plugin is off). See [Data retention](retention.md).
- **Languages**: one inbox for all languages; the site form's own words are Dutch or English (decision
  [0019](../decisions/0019-dutch-and-european-market.md)).

### Turning it off

The plugin uses the general guided turn-off (see [plugins](plugins.md) and decision
[0011](../decisions/0011-switchable-plugins.md)). On the contact form this works as follows (checked by tests):
- The impact report lists the pages that use the block and the number of rows in `contact_form_submissions`.
- The plugin defines no guards of its own.
- Once there are messages, the plugin "holds data". Switching it off then requires typing `contact-form`. The card
  then shows "Off, data kept".
- Blocks are kept and hidden by default. Alternatively they can be removed from the pages (a new working copy
  without them).
- **Export** gives all rows as JSON (`plugins.export` in the audit log).
- **Uninstall** (only while off, with the typed name) backs the messages up in `plugin_backups` and then empties the
  table and removes the settings. The backup can be downloaded and deleted later. The table itself stays, so
  switching the plugin on again starts empty.

## For developers

Code in `shade/plugins/contact-form/`:
- `plugin.ts`: the manifest. It declares `services: ['email']`, the `recipients` setting, the table and migrations,
  routes, the admin page, locales and sidebar entry (with `badge`), the actions and editor grants, the block and
  the MCP tool.
- `shared/actions.ts`: `CONTACT_FORM_ACTIONS` and the `ActionRegistry` augmentation.
  `shared/block.ts`: `contactFormBlock` (props, editor fields, variants, defaults).
  `shared/schema.ts`: `ContactSubmission`, `SubmitInput`, `ListSubmissionsQuery`, `MarkReadInput`.
- `server/service.ts`: `submit` (public, with spam checks, the published-page check and the notification),
  `listSubmissions`, `markRead`, `countUnread`.
- `server/notify.ts`: `recipientsOf` (parses the setting) and `notifyNewSubmission`.
- `server/routes.ts`, dispatched by `apps/admin/server/app/routes/plugins.ts`:

  | Method and path | Auth | Service |
  | --- | --- | --- |
  | `POST /api/visitor/contact-form/submit` | public, rate limit 5 / IP / 10 min | `submit` |
  | `GET /api/plugins/contact-form/submissions` (`search`, `unreadOnly`, `page`, `perPage`) | session | `listSubmissions` |
  | `PATCH /api/plugins/contact-form/submissions/:id` (`{ read }`) | session | `markRead` |
  | `GET /api/plugins/contact-form/submissions/unread-count` | session | `countUnread` |

- `server/mcp.ts`: `contact_form_list_submissions`, a read-only list (search, page, unread only) with action
  `contact-form.submissions.read`. Its exposure is `admin-only`, which means the loader **never registers it on the
  MCP server** (`shade/platform/plugins/define.ts`): it is kept for a future admin MCP surface. Exposing it to the
  AI would need `safe-for-ai` plus granting the read action to `ai`. The code comment asks for the client's consent
  first, because messages hold personal data.
- `server/contact-form.sql.ts`, table `contact_form_submissions`: `id`, `page_id`, `form_block_id`, `name`,
  `email`, `message`, `read` (default false), `read_by` (foreign key to users, set null on delete), `ip_hash`,
  `created_at`. Indexes on `created_at` and `read`.
- `migrations/0000_short_silver_samurai.sql`, generated by `drizzle.config.ts`. The plugin keeps its own
  migrations table `__drizzle_migrations_contact_form`, run through `scripts/plugins-db.mjs`.
- `site/Form.astro` (component, Dutch/English words, submit script, styles) and `site/index.ts` (maps
  `contact-form.form` to the component for `apps/site/src/plugins.ts`).
- `admin/InboxPage.vue` and `admin/locales/{en,nl}.json`.

## Tests

- `shade/plugins/contact-form/plugin.test.ts`: the manifest passes the loader's `validatePlugin` checks.
- `shade/plugins/contact-form/server/service.test.ts`:
  - `recipientsOf` keeps only valid addresses.
  - Postgres:
    - the plugin needs email and a recipient before it can be switched on;
    - a message is stored with a hashed IP and emailed to the recipients with Reply-To set to the sender;
    - honeypot and fast messages are dropped quietly;
    - a mail failure still keeps the message;
    - page and block ids are kept only for a published page that has that block;
    - list, search, unread only (boolean and string), mark read, unread count;
    - `ai` is refused, and an unknown id gives NOT_FOUND.
- `shade/plugins/contact-form/server/turn-off.test.ts` (Postgres): the impact report; the typed confirmation when
  data is held; removing blocks; blocks kept by default; export; uninstall refused while on or with the wrong name;
  backup, download and delete with audit entries; a blocking guard stops the turn-off.
- `e2e/tests/plugins-contact-form.spec.ts` (Playwright, admin): a posted message appears in the Inbox as unread,
  the sidebar badge shows a number, opening marks it read, Reply is a `mailto:` link, Mark unread works.
- `e2e/tests/plugins.spec.ts` (Playwright): switching the plugin on and off on the Plugins screen. Checks the
  sidebar entry, the 404 on its routes while off, the impact dialog, the typed confirmation and "Off, data kept".
- `e2e/site-tests/site.spec.ts`, "a visitor sends a message with the contact form": fills in the Dutch form on the
  built site, waits past 3 seconds, sees the success message, and finds the message (with a page id) through the
  admin API.

## Open points

- **Overlap with the core form builder.** [Forms](forms.md) has a full comparison table. In short: the form builder
  has editor-defined fields, per-form recipients, CSV export and delete. The contact form has fixed fields, a
  read/unread inbox with a sidebar badge, and one recipient list. Both use the same spam protection. Whether to keep
  both, or fold the inbox features into the form builder, is an open product decision.
- **No delete.** Messages hold personal data (name, email, message, IP hash). They cannot be deleted one by one
  before their retention period ends, other than by uninstalling the whole plugin, which keeps a backup.
- **No export from the inbox.** The only export is the plugin-level JSON export on the Plugins screen (admins only).
- **MCP tool not reachable.** `contact_form_list_submissions` is `admin-only` and so not registered anywhere today.
  It only serves as an example of the manifest (`docs/plugins.md` uses its name in the naming table).
- **The consent text is kept as sent**, not compared with the block's label (a translated page shows another text).
- **Recipients setting is not checked for valid addresses.** Any non-empty text completes the setup. Invalid
  addresses are skipped silently when mailing, so a typo can mean no email goes out at all. The help text says
  "separated by commas", but semicolons, spaces and new lines also work.
- **Notification email is English only**, whatever the site's or admin's language.
- **Form words: Dutch or English only.** Pages in other languages get the English words.
- **Block editor labels are not translated.** Block field labels are plain English, not translation keys.
- Unverified: whether the sidebar badge updates right after a message is marked read on the Inbox screen, without
  a reload.
