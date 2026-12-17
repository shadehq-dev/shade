/*
 * Every feature's part of the manifest (decision 0003, kernel/modules/manifest-parts.ts): each `manifest.ts` declares
 * its part on `ShadeModule` and registers how it is checked and registered. Loaded by every entry that loads modules
 * (`@shadestack/core/installed`, the core entry, the module SDK), so the loader knows every feature part before it runs
 * and a manifest type-checks with every part. A feature with a new part adds it here.
 */
// Which core modules exist and which can be switched off (decision 0003 point 20, decision 0019 point 3).
import './register-modules.ts'
import '../modules/ai/ai/server/mcp/manifest.ts'
// The cache capability (decision 0007 point 3): the modules' cache registers the capability it gives.
import '../modules/cache/cache/server/manifest.ts'
import '../features/consent/server/manifest.ts'
// Consent registers its public site data with delivery when its server part loads (RS9e): import it here, so the
// registration runs in every entry that loads modules, as it did when delivery imported siteConsent itself.
import '../features/consent/server/consent.ts'
import '../features/data/server/manifest.ts'
// The email capability (decision 0011): email registers the capability it gives.
import '../modules/email/email/server/manifest.ts'
import '../modules/content/entries/server/manifest.ts'
// The data sources' registry (RS9d): the manifest part `allowedSources` and `moduleContentSources`.
import '../modules/content/entries/server/content-sources.ts'
// The events modules publish (decision 0014): the manifest part `emits`.
import '../kernel/events/manifest.ts'
// Forwarding errors (decision 0018 point 11.5): errors registers the part a trusted module forwards them with.
import '../modules/errors/errors/server/manifest.ts'
// The capabilities of files, realtime updates, notify and webhooks (decisions 0013 points 16, 17 and 20, and 0014 point 11).
import '../modules/files/files/server/manifest.ts'
// A module's own shape in an instance's export (decision 0007 point 11.4).
import '../features/instance-export/server/manifest.ts'
// The kv capability and its privacy entry (decisions 0013, 0017): kv registers the capability it gives.
import '../modules/kv/kv/server/manifest.ts'
import '../modules/realtime/realtime/server/manifest.ts'
import '../modules/media/media/server/manifest.ts'
import '../modules/notify/notify/server/manifest.ts'
// The text of json fields in search (decision 0008 point 12).
import '../modules/search/search/server/manifest.ts'
import '../modules/content/paths/server/manifest.ts'
import '../modules/packages/packages/server/manifest.ts'
import '../modules/delivery/content-delivery/server/manifest.ts'
// The purge targets as a record entity, with their generated form to edit one (RS5i, gap G10).
import '../modules/delivery/content-delivery/server/entity.ts'
// Modules' jobs and the queue capability (decision 0007 point 8).
import '../modules/operations/queue/server/manifest.ts'
// Modules' background data migrations (decision 0004 point 6.1).
import '../modules/operations/data-migrations/server/manifest.ts'
import '../features/privacy/server/manifest.ts'
import '../features/retention/server/manifest.ts'
// The programs capability (decision 0006 point 2): the client's programs a trusted module calls through the host.
import '../modules/programs/programs/server/manifest.ts'
// The accounts a module's user columns refer to, which the personal data feature part checks (decision 0009).
import '../modules/accounts/accounts/server/account-table.ts'
// The accounts' own entities, registered for the instance's export from their declarations (RS5d): the export never imports this module.
import '../modules/accounts/accounts/server/entity-exports.ts'
// The contacts a module's contact columns refer to, which the personal data feature part checks too (decision 0012).
import '../modules/contacts/contacts/server/kept-data.ts'
// The contacts as a record entity, with their generated service on the People screen's path (RS5i).
import '../modules/contacts/contacts/server/entity.ts'
// Codes and signed links: the manifest part `links` and their retention (decision 0002 point 21.8).
import '../modules/business/codes/server/manifest.ts'
import '../modules/business/codes/server/codes.ts'
// Core's own link purpose: invitations to an organisation (decision 0009 point 24).
import '../modules/business/codes/server/organisation-invites.ts'
// Holds' sweep and what a removed module leaves of them (decision 0002 point 21.5).
import '../modules/business/holds/server/holds.ts'
import '../modules/business/holds/server/sweep.ts'
// What a removed module leaves of its time rules (decision 0002 point 21.4).
import '../modules/business/time-rules/server/time-rules.ts'
// The mailing lists' personal data and retention, and what email asks of them (decisions 0013 point 24, 0002 point 21.1).
import '../modules/business/mailing-lists/server/kept-data.ts'
// User roles (decision 0009).
import '../modules/accounts/accounts/server/manifest.ts'
import '../modules/webhooks/webhooks/server/manifest.ts'
// The channels capability (decision 0013): the kinds of message a module sends to the team's chats.
import '../modules/channels/channels/server/manifest.ts'
// The One-Stop-Shop report's sources (decision 0002 point 21.6).
import '../modules/business/tax/server/manifest.ts'
// The country contract's first country module: while `country-nl` is on, it registers the Netherlands' rules (decision 0019 point 2.5, RS10b).
import '../modules/country-nl/country-nl/server/index.ts'
// Fiscal records' privacy and retention (decision 0002 point 21.9).
import '../modules/business/fiscal-records/server/fiscal-records.ts'
// The fiscal records as a record entity, with their generated read-only list (RS5i, gap G3).
import '../modules/business/fiscal-records/server/entity.ts'
// Terms acceptances' privacy and retention (decision 0002 point 21.11).
import '../modules/business/terms/server/terms.ts'
