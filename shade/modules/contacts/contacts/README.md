# Contacts and the People screen

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Personal data per person](https://docs.shadehq.dev/guide/people-and-security/privacy) and the module SDK's
[contacts](https://docs.shadehq.dev/developers/modules/background-and-services) in the docs are made of in the code
(decision 0002 point 24), and its tests. The `contacts` module (decision 0002 point 24, moved out of the business layer
on 2 December 2026; decision 0019 point 3.1): always on, used by the mailing lists, codes, terms and fiscal records. Ported to this folder
(`shade/modules/contacts/contacts/`) in RS9c; the link on an account's sign-in is the accounts module's own call into
this module (`linkSignedInAccount`), so the always-on module needs no switched one.

## Code

- Table: `server/contacts.sql.ts`, `contacts`: one row per email address a module met (normalised, unique),
  `confirmed_at`, `language` (last used) and `account_id` (the user account, set to null when it goes). Room for a
  confirmed phone number later (notify's notification methods, 0002 point 24.7): a second column, not a second kind of contact.
- Service: `server/contacts.ts`:
  - `findOrAddContact(ctx, { email, language })`: the contact's id, added when new, the same answer either way; never
    confirms or links anything (anyone can type an address). The SDK exports it.
  - `confirmContact(ctx, id)`: a module proved the address (appointments' confirm link). The SDK exports it.
  - `confirmAccountContact(db, account)`: registered with the accounts part's `onAccountSignIn`, so signing in with a
    confirmed address confirms the contact of that address and links it to the account (0002 point 24.3).
  - `findOrAddContacts(db, emails)`, `contactIdOf(db, email)`, `contactIdsByEmail(db, emails)` and
    `contactEmail(column)` (the address as an SQL expression) and `contactAddresses(db)` (every contact's id and address
    as a subquery to join once, for counts over many rows): for the business parts whose tables refer to a contact
    (the mailing lists), through the front door `server/index.ts`.
  - `listContacts` and `getContact` for the People screen: permission `private.read`.
- Privacy: `server/kept-data.ts` registers the table (`registerContactTable`: a module table referring to it must be
  in an erasing `personalData` source, or the module does not load), where a person's contacts are found
  (`registerContactDirectory`: the contact of the address and those linked to its accounts) and the contacts as the
  kind `contacts`, erased after every other source and before the accounts; a contact that rows the law keeps still
  refer to (`contactReference` is on delete restrict) stays, counted as kept.
- SDK (`shade/module-sdk/server.ts`, experimental): `contactReference(name)`, `contactEmail(column)` (the address as
  an SQL expression), `contactConfirmed(column)` (whether it proved its address, as an SQL expression: the forms
  module leaves its confirm link out for one that did), `ownedByContact(column, user)` (a user route's own
  rows), `findOrAddContact`, `confirmContact`.
- API: `GET /api/contacts` (`page`, `perPage`, `search`) and `GET /api/contacts/:id`, session only
  (`apps/api/src/http/controllers/contacts.ts`).
- Admin: `admin/pages/contacts/index.vue` (the list, in Settings → People) and `admin/pages/contacts/[id].vue` (a contact
  with every module's panel: the `admin` part's `contactPanels`, `ModuleContactPanelProps`, each shown to who may
  perform its `requires`).

## Tests

- `shade/test/modules/contacts/contacts/server/contacts.test.ts` (Postgres): one contact per address, the same id either way;
  a typed address links no account, a confirmation link confirms without linking, signing in confirms and links; the
  list and a contact are for admins only; privacy finds and erases by contact, keeping a contact that kept rows refer
  to; the contacts linked to an account are found by the account's address.
- `shade/test/modules/accounts/accounts/server/accounts.test.ts`: signing in confirms the contact and links it.
- `shade/test/kernel/modules/loader.test.ts`: a table referring to contacts needs an erasing source.
- `shade/test/modules/packages/packages/server/admin-parts.test.ts`: `contactPanels` are checked and listed as places.
- The first accounts' tests: commerce's and appointments' `test/server/service.test.ts` (orders and bookings by contact,
  the panels' routes, privacy).
- No browser test of the People screen yet.
