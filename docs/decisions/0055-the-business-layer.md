# 0055 — The business layer: facts several product plugins must agree on, kept once by core

**Status: Accepted** (18 November 2026). Built batch by batch in phase E of shade-workspace:
plans/core-boundary-batches-2026-11-15.md. Contacts and money are built and move into the layer there. Amends
[0004](0004-the-code-and-the-api.md) point 5 (the layers), [0049](0049-what-belongs-in-core.md) points 1 and 3, [0053](0053-plugins-stay-apart-and-connect.md) point 1.4,
[0010](0010-services-shade-gives-plugins.md) point 8 and [0018](0018-privacy-and-the-european-market.md) points 3
and 9. Written in the shape of the F5 proposal (short points, no file lists); build detail goes to each part's
README.

## Context
An evaluation of phase E's first move (E1, calendars into appointments) on 18 November 2026 found that the calendars
part mixes two things: generic time primitives (opening periods, closed days, an atomic hold on a place) and
appointments' product logic (slot length, notice, horizon, the booking-rule editor). Moving it whole would put the
primitives in one plugin, and rentals, restaurants and events would then depend on appointments. A sweep of the
official plugins and the catalogue the same day found more such primitives, each written by hand in one plugin today
or planned in several: commerce's stock reservations and its two invoice number tables, its VAT rules (K3), invoices
kept for seven years, the confirmation links of appointments and of 0053 point 6, and the status guard of
deliveries. Dimitri accepted a new layer for them that day.

0049 point 3 puts product features in plugins; 0053 point 1 keeps plugins apart. Both still hold. The parts below are
not product features: each is a fact that two or more product plugins must state the same way, and where getting it
wrong breaks a law, money or capacity.

## What it decides
1. **A `business` layer between foundation and content.** The architecture map gets a layer of its own, above
   foundation and below content (0004 point 5 lists the layers; the map follows).
2. **The test.** A part belongs in `business` when it models a fact two or more product plugins must agree on (a
   person, a place, a time, an amount, a count, a number or a proof) and a mistake breaks law, money or capacity. A
   part that one plugin alone needs stays in that plugin; a general web need with no business fact in it is
   foundation's (0049 point 2).
3. **No product decisions.** A business part holds no prices, booking rules, flows or screens beyond its own
   settings. It answers "is this time open", "hold one of these", "the next number", never "what does a booking
   cost" or "may this customer book".
4. **What it may use.** Business parts use foundation (audit, privacy, retention, files, users, the queue, events)
   and each other where the map lists it. Content, publishing, management and the frontends may read them. A business
   part never reads entries.
5. **Always on.** Business parts have no feature switch: plugins depend on them and their data is often kept by law.
   Fiscal records follow the `files` switch, since their documents live there.
6. **Each part is offered through the plugin SDK**, experimental until a second, different plugin uses it (0009
   point 6), and built with its first user ([0049](0049-what-belongs-in-core.md) point 2). Experimental covers the
   SDK's shape only: what a business part stores follows the release rules, and the second user is a different plugin,
   not a fixture.
7. **The parts.**
   1. **Contacts** (built, C12b; moved from foundation in EB1): one contact per person, as 0053 point 6 decides. The bulk
      mail lists of 0010 point 31 are keyed to contacts when it moves, not later: they are a business part of their
      own, the mailing lists (point 7.12), since email (foundation) may not use contacts.
   2. **Money** (built, C9; moved from the kernel in EB1): the money amount type, with a browser-safe shared export for
      frontends and admin code. Its VAT helpers go to tax (point 7.6).
   3. **Locations**: a place of the business with its address; countries with their EU membership; address formats
      and postcode checks per country. First users: the invoice's seller, appointments per location, rentals, the
      website's structured data.
   4. **Time rules**: opening rules (weekly periods with no overlap, closed dates, intervals that are open between
      two moments, correct across clock changes) and recurrence (every week, the nth weekday of a month, monthly,
      yearly, with exceptions), plus an opening-hours admin field. The site's time zone and its helpers stay in the
      kernel. First users: appointments, restaurants, rentals, events and courses.
   5. **Holds**: hold N of a resource until an expiry, or a time range (overlap refused, with an optional buffer);
      confirm or release; atomic in Postgres; expired holds swept; live counts through the realtime islands (C13). A
      waitlist is a feature of holds: ordered claims and offers that expire. A plugin names its resources; holds keep
      no resource catalogue. First users: commerce's stock reservations (replacing its own) and appointments' slots
      (replacing calendar bookings), then events, rentals and restaurants.
   6. **Tax (VAT)**: categories and rates for the 27 EU countries (moved out of commerce, K3), reverse charge for EU
      businesses, exports at 0%, and the One-Stop-Shop split per country as a report for the business's return. A VIES
      check of a VAT number is optional and declared: off by default, since SHADE calls no outside service unless
      the business chooses it (0018 point 3), and when VIES does not answer the format check decides and the order
      says so. First users: commerce, then events, memberships, rentals and quotes. Donations are outside VAT.
   7. **Numbering**: gap-free series per plugin per year, taken inside the caller's transaction, as Dutch invoice law
      asks; a Postgres sequence leaves gaps and is not used. First users: commerce's invoices, orders and credit
      invoices (replacing its two tables), then memberships, donations and quotes.
   8. **Codes and signed links** (built, EB3): a code or link bound to one purpose, expiring, kept only as a keyed
      hash (its key sealed like a provider's secret, so codes outlive a rotation of APP_SECRET), redeemed atomically
      under a use limit, with a readable alphabet for codes people type. A link names the contact it is sent to, and
      using it confirms that contact: this is the contact confirmation link of 0053 point 6.3. SHADE serves links
      itself: the owner of a purpose gives what a link shows and does as data, never HTML, and SHADE shows it on its own
      page (styled with the site's theme when a plugin gives one) or on a frontend's page of its own, which reads the
      same data through the user API. First users: appointments' confirm, cancel and reschedule links, then event
      tickets' QR codes, discount codes (commerce-next SH1), organisation invites (0054 point 4) and newsletter double
      opt-in.
   9. **Fiscal records**: an issued document (its number from point 7.7, an immutable file, its legal retention:
      seven years in the Netherlands). A fiscal record is kept by law: an erasure counts it as kept until its end
      date, and core's privacy owns that rule (0018 point 3). First users: commerce's invoices and credit invoices,
      then memberships and donations.
   10. **Lifecycle guard**: an SDK helper, not a workflow engine. A plugin gives a table of allowed transitions; a
       change updates only where the status is one of the sources, and writes the audit entry and the event in the
       same transaction (the shape the deliveries already use). First users: commerce's orders, then bookings,
       memberships and editorial reviews.
   11. **Terms acceptance**: which version of which terms a person accepted and when, and the EU's 14-day right of
       withdrawal with its exceptions (dated leisure services such as events are exempt). It lives in `business` and
       keeps its proof in consent's receipt store (0049 point 9.3): consent is about what a site may load, terms are
       a contract, and the plugins that sell need the second. First users: commerce, then events, rentals,
       memberships and appointments.
   12. **Mailing lists** (built, C4; moved from email in EB1): plugins' bulk mail lists (0010 point 31), a subscription
       per plugin, list and contact, with double opt-in and the proof of consent. Email (foundation) may not use
       contacts, so the lists sit here and email sends their mail; blocked addresses and erased people's objections
       stay email's. First users: the `newsletter-probe` fixture, then the newsletter plugin.
8. **Calendars split.** Core's calendars part goes: opening rules become time rules (point 7.4), bookings become
   holds (point 7.5), and slot length, notice, horizon, slot generation, the calendar settings and the booking-rule
   half of the editor move into appointments. The `calendars` capability and its feature switch go with it.
9. **Plugins depend on business parts, not on each other.** Rentals, restaurants and events use time rules and
   holds directly; none of them requires appointments.

## Rejected alternatives
- **Calendars into appointments whole** (E1 as first planned): rentals, restaurants and events would require
  appointments for its time rules, or copy them.
- **A business plugin the others require**: every selling plugin would require it, it would be core in all but name,
  and erasure's "kept by law" would depend on a plugin being on (the same reason as 0053's contacts).
- **The parts spread over foundation**: foundation is the general web; these are facts of a business, and a layer of
  their own keeps the test (point 2) visible in review and in the map.
- **Form intake schemas**: the forms plugin's contract (forms-next) is one plugin's; others read it through its event.
- **A workflow engine**: flows are product decisions (point 3); the lifecycle guard is the shared part.
- **Payment ledgers**: bookkeeping software keeps ledgers (0018 point 9); payments and fiscal records cover the sale.
- **Resources as a part** (a catalogue of rooms, bikes, staff): each plugin's resources differ; holds take a
  plugin's resource key.
- **A new scheduler**: core's schedules and the queue serve the expiry sweeps and reminders.
- **The PDF writer**: not a business fact; it becomes an SDK package when tickets need it.
- **Currencies beyond the euro**: one business, EUR only; the money type keeps its currency field.
- **Refunds as a part**: a refund is a payment (the payments plugin) and a credit invoice (fiscal records).
- **The lowest price of the last 30 days**: a rule of price reductions in a shop, commerce's.
- **Reviews and age checks**: product features of one plugin each, not facts several must agree on.

## Threat model
| Threat | Answer | Test |
| --- | --- | --- |
| The last place held twice, or a time range double-booked | Holds are atomic in Postgres: a count under a lock, a range under an exclusion on overlap with its buffer | To be built |
| Held stock never released after an abandoned checkout | Every hold has an expiry and a sweep releases it; a confirm after expiry is refused | To be built |
| A gap or a duplicate in an invoice series | The number is taken in the caller's transaction from a row per series, never a sequence; a rollback returns it | To be built |
| A code guessed, replayed or used beyond its limit | Codes are long enough for their purpose, kept as hashes, bound to one purpose, expiring, redeemed atomically under the limit; a refusal never says why | To be built |
| An invoice erased, or changed after it was issued | A fiscal record's file is immutable; erasure counts it as kept by law until its end date | To be built |
| A status jumps a step, or two changes race | The guard updates only where the status is a source; the loser changes nothing and is told | To be built |
| A VAT number sent abroad without the business choosing it | VIES is off by default and declared on the consent screen when on | To be built |
| A business part grows product rules | Point 3, checked in each batch's review | Review |

## Revisit when
- A third plugin needs a fact the parts don't hold, the same way: it is a new part through point 2.
- A business part is used by one plugin only a year after 0.1.0: it moves into that plugin.
- A client sells outside the EU or in another currency.

## History
- 18 November 2026: accepted by Dimitri after the calendars evaluation and the sweep of primitives; terms acceptance
  placed in `business` with its proof in consent's receipt store. 0004, 0049, 0053, 0010 and 0018 amended. (History moves
  to the appendix of F5 with the rest.)
- 18 November 2026: principles review (Dimitri): point 6: experimental covers the SDK's shape only (0009 point 6); "built with a user" is 0049 point 2's now.
- 18 November 2026 (EB1): contacts and money built in the layer (`shade/business/<part>`); the bulk mail lists keyed to
  contacts as the mailing lists, a business part of their own (point 7.12; email keeps sending, blocks and objections); money
  moved here rather than in E2, its VAT helpers left in it for EB4.
- 18 November 2026 (EB3): codes and signed links built (point 7.8), with a keyed hash rather than a plain one (a short
  typed code has too little entropy for a plain hash); links served by SHADE from the owner's data, on its page or a
  frontend's own (Dimitri: the page must be a default a developer can replace); the contact confirmation link is a link
  that names its contact (0053 point 6.3). Appointments' reschedule link moved here from BK3.
