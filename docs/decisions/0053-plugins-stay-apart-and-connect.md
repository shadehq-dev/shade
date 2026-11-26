# 0053 — Official plugins stay apart and connect through four ways, with one contact core keeps

**Status: Accepted** (17 November 2026). Built: point 6 (batch C12b, 18 November 2026), points 2 and 4 for the forms plugin (batch E3a, 18 November 2026), point 3 with the payments plugin's part of points 2 and 7 (batch E2, 18 November 2026), point 7 for commerce (SH4), and point 8's cart for commerce (26 November 2026). Still to be built, each with its first user and marked in its point: the rest of point 5's panels, point 7's tools for the other plugins, commerce's order status and appointments' booking in point 8. It sorts the extension points 0049 already plans
(D2, D3, D7, D8, C3, C7, C8, C12, T2; shade-workspace: plans/core-boundary-batches-2026-11-15.md) by what native
integration between official plugins needs, and adds two: contributed starters that ask for an item, and a contact
core keeps (batch C12b). It amends [0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 21 (what a
contributed starter may ask), [0011](0011-visitors-routes-and-groups.md) points 5 and 6 (the contact beside the
account) and [0018](0018-privacy-and-the-european-market.md) point 3 (finding and erasing a person by contact).

## Context
Dimitri asked (17 November 2026) which building blocks are missing for the official plugins to work together as
natively as website editing and commerce, and as forms will once it is a plugin; and whether a plugin owns a part of
another or each stays in its own plugin, open to connections. A reading of the code that day:

- **Each plugin stays in its own package.** No official plugin imports another's server code or tables. Commerce,
  appointments and analytics import `@shadestack/plugin-website/sdk` as an optional peer, only to write the starters
  they hand over (`plugins/commerce/server/starters.ts`, likewise in the others).
- **Contributions flow one way.** Website editing is the only receiver, of one key: `accepts: { starters }`
  (`plugins/website/plugin.ts`, `plugins/website/shared/starters.ts`). Commerce, appointments and analytics give.
  A contributed starter is fixed JSON. Website's own Form starter asked for a form when it was added (`form: true`,
  `AddStarterInput.form`); a contributed one could not ask for anything (changed by point 4, built 18 November 2026,
  batch E3a).
- **The event bus has no official listener.** Commerce emits `order.created`, `order.paid`, `order.cancelled` and
  `order.refunded`; no official plugin has an `on` part ([0051](0051-one-event-bus.md)). The forms and payments
  adapters wait for their plugins (0051 point 6).
- **`requires` and `shares` are unused** by the official plugins. There is no call from one plugin to another
  (D8 is planned with the payments plugin, E2).
- **Data binding** across plugins is core's data sources: commerce's `productsSource` is the only one.
- **Every plugin keeps its own copy of a person.** `commerce_orders.email` and `appointments_bookings.email` are plain
  text; core's form submissions kept answers by position (they are the forms plugin's now, by key). They meet only in privacy's find and erase by email
  (each plugin's `personalData` source). Nothing can say "this person booked, ordered and wrote to us", and the
  profile table of 0011 point 6 covers people who signed in, not the guests who place most orders and bookings.
- **The admin can't be extended across plugins.** `admin.settings` sections add to a plugin's own page; editor slots
  and list columns (D2, D3) are planned for core's entries only.
- **MCP tools**: only website editing has them, so an AI building a page can't read or set up products, services or
  forms.
- **The shared primitives forms and commerce stand on** are part built. Incoming webhook verification (C1) is merged
  (shade#249), and the money type (C9) is being integrated with C2, C5, C6 and C13 as phase C's first wave. Notify
  channels (C3), a spam helper (C7) and plugins' email templates (C8) are built and stable (the forms plugin is their second user, E3a);
  uploads on plugin routes (D7) are not: only its session-only part is built (`personal: true`), and uploads wait for
  the first plugin that needs them after 0.1.0.

## Decision
1. **Each plugin owns its own data and screens; no plugin owns a part of another.** A plugin connects to others in
   four ways only, chosen in this order:
   1. **Contributions**: data one plugin hands another, which the receiver checks and uses
      ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 21). Neither requires the other. For what
      shows inside another plugin: starters in the website editor, panels on another plugin's screens.
   2. **Events**: a fact one plugin states and others hear ([0051](0051-one-event-bus.md)). Neither requires the
      other. For what happens after: an order paid, a form sent, a booking confirmed.
   3. **Calls**: a typed function one plugin offers and another calls (point 3). Only with `requires`, so only where
      one plugin can't do its job without the other: commerce taking a payment.
   4. **Core's shared primitives**: what every plugin needs the same way, kept once in core (notify, spam checks,
      email templates), and the business layer's facts several product plugins must agree on (the contact of point 6,
      money, locations, time rules, holds, tax, numbering, codes, fiscal records; [0055](0055-the-business-layer.md)).
      A plugin that needs opening rules or holds uses those parts, never another product plugin: rentals,
      restaurants and events do not require appointments.

   A giver may use the receiver's SDK to write what it contributes, as an optional peer; it never imports the
   receiver's server code or tables, at build time or at run time. That is what keeps plugins apart: no plugin imports
   another's server code or reads its tables, and they connect only in the four ways above.
2. **Events first.** Integration between commerce, appointments and forms goes through events wherever nobody waits
   for an answer. The forms plugin emits `forms.submission.received` (shade-workspace:
   plans/forms-next-2026-11-17.md); the payments plugin emits `payments.payment.<status>`; commerce and appointments
   hear what they act on. (Built for forms, 18 November 2026, batch E3a; decided with Dimitri, a change of this point's first wording:) a
   plugin that wants form submissions hears `forms.submission.received` in its manifest's `on` and filters on `form.key`
   itself ([0051](0051-one-event-bus.md) point 6); an admin connecting a form to a plugin, a resend and a per-form
   webhook consent are not rebuilt and wait until after 0.1.0. (Payments: built with E2, 18 November 2026: the payments plugin emits `payments.payment.<status>`.)
3. **Calls between plugins (D8).** A plugin offers functions in a manifest part (`provides`), each with a Zod input
   and answer, the same shape as a route's typed answer. A plugin that `requires` it calls them by name with checked
   input and gets a checked answer. The call runs for whoever caused it (`forPlugin`), and the offering plugin checks
   permissions as in its own routes. Untrusted plugins neither offer nor call (0009 point 20). First users: commerce
   calls payments to start a payment, appointments for a deposit. Built with E2 (18 November 2026): the manifest part
   `provides` (`definePluginCalls(contract, handlers)`) and `callPlugin(ctx, plugin, contract, name, input)`, both
   sides checking input and answer; the offering plugin publishes its contract (the schemas) from a browser-safe entry
   of its package (`@shadestack/plugin-payments/shared`), which the caller imports as a peer dependency, never its
   server code. The handler runs with the caller's context made the offering plugin's (`forPlugin`), in the caller's
   transaction when it is given one, and is told the caller's name, by which it keeps each caller to its own records.
   Experimental until a second, different pair uses it.
4. **Contributed starters may ask for one item.** A contributed starter may declare one pick: an item of one of its
   giver's data sources, chosen when an admin adds it ("which form?", "which product?", "which service?"). The editor
   shows the source's items, fills the chosen id into the starter's defaults and allows the starter once per item, as
   its own Form starter did. Website's Form starter became this, given by the forms plugin; `form: true` is gone.
   A plugin that offers a pick offers the data source too, so the same items bind in any frontend. (Built 18 November
   2026, batch E3a: the starter declares `pick` as `{ source, parameter, prop, label }`; the editor puts the chosen
   item as the starter's source property default `{ source, parameters: { [parameter]: id } }` and allows the starter
   once per item, named `<starter>-<item title slug>`; the forms plugin's Form starter with its data source
   `forms.forms` is the first user.)
5. **Panels across plugins are contributions too.** A plugin whose screens others may add to declares what it accepts
   (`accepts: { orderPanels }` on commerce, for example), as the website editor accepts starters; the giver's panel is
   an admin module, shown only while both are on and only to whom the receiver's screen shows. Core's own screens get
   their slots as 0049 point 8 plans (D2, D3; the entry editor's and list's are built, batch E4). (the rest to be built, each with its first user)
6. **One contact per person, kept by core.** Contacts are a part of the business layer
   ([0055](0055-the-business-layer.md) point 7.1). Core keeps a `contacts` table: one row per email address a plugin met,
   with or without an account.
   1. A contact holds the address (normalised), when it was confirmed, the language last used and the account it
      belongs to, if any. Nothing else: what a plugin knows about the person stays in the plugin's own tables.
   2. The SDK gets `contactReference(name)` (a column referring to a contact, like `userReference`) and
      `findOrAddContact(ctx, { email, language })`, which returns the contact's id and never says whether it was new.
   3. A contact is confirmed only when the person proves the address: a confirmation link a plugin sends through
      core, or signing in. An account is linked to a contact only by a confirmed address. The confirmation link is
      core's signed link (0055 point 7.8) that names the contact it was sent to: using it confirms the contact (built
      with EB3, 18 November 2026).
   4. Plugins' tables with a `contactReference` are personal data by construction: privacy finds, exports and erases
      by contact, through each plugin's `personalData` source, and a contact is erased with everything that refers to
      it. Find by email stays for plain columns that predate it.
   5. A plugin sees only its own rows of a contact. Seeing what others know is the admin's People screen, where each
      plugin adds a panel for a contact (point 5); the team member needs each plugin's own read action.
   6. The profile table of 0011 point 6 stays for what a plugin keeps about an account; a contact is the person
      before and beside any account. An organisation groups accounts ([0054](0054-organisations-group-accounts.md));
      it holds no contacts.
   7. A contact is found by its email address now. It may later carry a confirmed phone number, for notify's
      WhatsApp and SMS notification methods (C3): a second way to find and confirm the same contact, confirmed the same way, not a
      second kind of contact.
   Built as batch C12b (18 November 2026): core's `contacts` part with the People screen (`/people`, permission
   `private.read`) and the `admin` part's `contactPanels`; the SDK's `findOrAddContact`, `confirmContact`,
   `contactReference` (on delete restrict, so rows the law keeps keep their contact), `contactEmail` and
   `ownedByContact`, all experimental until a second, different plugin's data refers to contacts. Signing in confirms
   the contact of the address and links it to the account. Commerce's orders and appointments' bookings are its first
   users (appointments' confirm link confirms the contact); the forms plugin's submissions are linked to a contact
   through the field with the purpose `email`, unconfirmed (built 18 November 2026, batch E3a); its confirmation to
   the sender carries core's confirmation link while the contact is unconfirmed (batch FO1, 19 November 2026; the SDK's
   `contactConfirmed` says which). Core's confirmation link came with the business layer's codes and signed links (0055 point 7.8, EB3): a
   link that names its contact confirms it when used; a plugin that proved the address another way still calls
   `confirmContact`.
7. **Every official plugin offers MCP tools for its own data**, under its own permissions, so the AI that builds a
   page can also read and set up what the page shows. (built for commerce, SH4, and payments, E2; to be built for the
   others, per plugin)
8. **Headless helpers ship with their plugin.** Commerce and appointments each ship the cart, slot and booking state
   and actions as a framework-free client package of their own, `@shadestack/<plugin>-client` in the plugin's
   repository, published from it at the plugin's version
   ([0017](0017-frontends-and-the-rendering-core.md) point 3). The website editor's starters keep the same state in
   the browser (`shade.kept.*`), so a site may mix them with pages of its own (T2). Website editing is one frontend,
   not the way in. (commerce's cart built, 26 November 2026; its order status and appointments' booking to be built)
9. **Order.** The shared primitives come first: C1 is built and C9 is in phase C's first wave; C3, C7 and C8 follow
   in phase C, and D7 comes with E3. Then the contact (point 6, beside C12) and D8 (point 3, with E2),
   then the payments plugin (E2) and the forms plugin (E3) with points 2 and 4, then panels (point 5), MCP tools
   (point 7) and the headless helpers (point 8).

## Rejected alternatives
- **A plugin owning a part of another** (commerce's starters living in website editing, website code in commerce):
  each pair would tie two release lines together, and a client without website editing would carry its code.
- **An integration plugin per pair** (commerce-for-website, forms-for-commerce): the number of plugins grows with
  every pair, and each breaks when either side changes.
- **Calls without `requires`**: a call that may find nobody answering makes every caller handle a missing plugin;
  events and contributions already serve the cases where neither needs the other.
- **A contacts plugin the others require**: every official plugin would require it, it would be core in all but
  name, and privacy's erasure, which core guarantees ([0049](0049-what-belongs-in-core.md) point 1), would depend on a
  plugin being on.
- **Matching people by email alone** (today): typos split one person into two, an address someone else typed joins
  two, and nothing can be confirmed or linked to an account.
- **Contacts holding every plugin's fields** (a CRM in core): a product feature in core (0049 point 3), and one
  table every plugin writes to.
- **A core part per kind of contribution** (`starters` or `panels` in core): it puts the receivers' words into core
  (0009 point 21).

## Threat model
| Threat | Answer | Test |
| --- | --- | --- |
| A visitor learns whether an address is known (enumeration) | `findOrAddContact` answers the same either way and public routes never return a contact | To be built |
| Someone types another person's address and sees their orders or bookings | Data of a contact shows to a visitor only through a confirmed address or the linked account; an unconfirmed contact links to no account | To be built |
| A plugin reads what another plugin keeps about a contact | The contact holds no plugin data; each plugin reads only its own tables; the People screen checks each plugin's read action | To be built |
| Erasure misses a copy | Every `contactReference` column must be in an erasing `personalData` source or the plugin does not load, as for `userReference` (0011 point 5) | To be built |
| A plugin calls another beyond what its user may do | Calls run for whoever caused them and the offering plugin checks as in its routes; untrusted plugins can't call | `shade/test/kernel/plugins/calls.test.ts`: "runs a call of a plugin it requires, with checked input and answer, as the offering plugin for whoever caused it", "refuses a plugin that does not require the other, code that is no plugin's, an unknown call and an offering plugin that is off", "checks provides on its own: names, schemas and handlers; never in an untrusted plugin"; shade-plugin-payments `test/server/service.test.ts`: "keeps a plugin to its own payments: …" |
| A contributed panel or starter shows data its viewer may not see | The receiver checks each contribution with its schema and shows panels only where its own screen shows; the giver's module reads through its own routes and actions | To be built |

## Consequences
- New in core: the `contacts` table and its SDK names (`contactReference`, `findOrAddContact`), privacy by contact,
  the People screen, the `provides` part and the call (D8).
- New in the website plugin: a starter's pick (built, batch E3a); its Form starter moved to the forms plugin.
- Commerce, appointments and the forms plugin refer to a contact instead of keeping a bare email; they emit and hear
  events and offer MCP tools; commerce and appointments ship headless helpers.
- The glossary gets **contact** (NL contact): a person known by an email address, with or without an account.
- The batch plan gets C12b and adds points 4, 5 and 7 to the batches that build their first users.

## Revisit when
- A pair of plugins needs an answer from each other without one requiring the other: events and contributions were
  not enough.
- A client asks for contact fields shared by every plugin (a company, a postal address): that is a CRM, a plugin of
  its own.
- A contact needs to be found by something other than an email address or a confirmed phone number.

## History
- 17 November 2026: proposed, from Dimitri's question about the building blocks between official plugins and his
  answer that a shared person is necessary, and a reading of the code at workspace `origin/main` that day.
- 17 November 2026: accepted by Dimitri, with two changes: a contact may later carry a confirmed phone number for
  notify's notification methods (point 6.7), and the Context and the order (point 9) say what of phase C is built or in its first
  wave. 0009 point 21, 0011 points 5 and 6 and 0018 point 3 amended; C12b added to the batch plan.
- 18 November 2026: point 6 built (batch C12b), with commerce's orders and appointments' bookings as its first users.
- 18 November 2026: point 1.4 names the business layer's parts ([0055](0055-the-business-layer.md)); catalogue plugins depend on them, not on appointments; contacts are a business part (point 6) and the confirmation link comes with its codes (Dimitri).
- 18 November 2026: principles review (Dimitri): point 1 says the rule against importing covers server code and tables; plugins connect only through contributions, events, `requires` calls and core's shared parts.
- 18 November 2026 (EB3): point 6.3's confirmation link built as a signed link that names its contact; using it confirms the contact (Dimitri approved the design).
- 18 November 2026: batch E3a built points 2 and 4 for the forms plugin: the event `forms.submission.received` with subscribers filtering on `form.key` (the admin's per-form connect, resend and webhook consent wait until after 0.1.0, Dimitri), and a starter's `pick` with the forms plugin's Form starter first; submissions link to an unconfirmed contact (point 6).
- 18 November 2026: point 3 (D8) built with batch E2, with commerce calling the payments plugin as its first user (Dimitri chose a contract published from the offering plugin's `/shared` entry, the call in the caller's transaction, and the caller's name given to the handler); point 2's payments events and point 7's payments tools built with it.
- 19 November 2026: batch FO1 made the forms plugin's confirmation to the sender a user of point 6.3's link (sent only while the contact is unconfirmed, `contactConfirmed` in the SDK, experimental); point 6.7 says notification methods, as notify's channels are called since batch FO6a.
- 19 November 2026: point 5's core slots built with batch E4: the entry editor takes `entryActions` (next to Publish), `entryChips` (in the status row) and `panels`, and the entry list takes `entryColumns` (a badge per entry, with an optional filter), declared in a plugin's `admin` part; the website editor mounts the same `entryActions` slot. The editorial plugin is their first user.
- 26 November 2026: point 8's helpers are a package of each plugin's own, not an entry of its package (the plugin's package is a signed bundle, not an npm package), and the starters share their kept state instead of calling them; commerce's cart built as `@shadestack/commerce-client` (Dimitri approved the plan; [0017](0017-frontends-and-the-rendering-core.md) point 3 amended).
