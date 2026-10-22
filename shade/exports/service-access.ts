/**
 * Who may call each service that `@shadestack/core/services` and the plugin SDK's server entry export (decision 0019,
 * point 1; CLAUDE.md: every service starts with a permission check). `service-access.test.ts` finds every exported
 * function whose first parameter is a context or a database and holds it to its line here; a service missing from this
 * table fails, so each new one is decided on purpose. One line per service, A–Z within each group:
 *
 * - `checks`: refuses an anonymous caller (UNAUTHORIZED) and an editor whose role grants nothing (FORBIDDEN) before it
 *   reads or writes anything. `args` are what it is called with after the context, where the permission depends on
 *   them (the collection's slug).
 * - `signedIn`: refuses an anonymous caller (UNAUTHORIZED) before it reads anything; what it then shows or changes is
 *   the caller's own, or filtered by the caller's rights.
 * - `refuses`: refuses with these codes before it reads anything, for the reason given.
 * - `readsFirst`: refuses an anonymous caller (UNAUTHORIZED) before it reads anything, then reads its target, because
 *   the target decides which permission applies (a review request's collection), and checks that permission; the test
 *   checks the first and that its own code calls a permission check.
 * - `open`: needs no actor, on purpose, for the reason given.
 * - `internal`: takes a database (or a context with only one) and no actor, so it cannot check one: for the reason
 *   given, every caller checks first. The test holds every such export to this kind, so each is decided on purpose.
 */

type Code = 'UNAUTHORIZED' | 'FORBIDDEN'

export type ServiceAccess
  = | { kind: 'refuses', anonymous: Code, noRights?: Code, args?: readonly unknown[], why?: string }
    | { kind: 'readsFirst', why: string }
    | { kind: 'open', why: string }
    | { kind: 'internal', why: string }

const checks = (...args: unknown[]): ServiceAccess => ({ kind: 'refuses', anonymous: 'UNAUTHORIZED', noRights: 'FORBIDDEN', args })
const signedIn = (...args: unknown[]): ServiceAccess => ({ kind: 'refuses', anonymous: 'UNAUTHORIZED', args })
const refuses = (anonymous: Code, noRights: Code | undefined, why: string, args: unknown[] = []): ServiceAccess => ({ kind: 'refuses', anonymous, ...(noRights ? { noRights } : {}), args, why })
const readsFirst = (why: string): ServiceAccess => ({ kind: 'readsFirst', why })
const open = (why: string): ServiceAccess => ({ kind: 'open', why })
const internal = (why: string): ServiceAccess => ({ kind: 'internal', why })

/** Any id: the check comes before the row is looked for. */
const ID = '00000000-0000-4000-8000-0000000000a1'
/** A built-in collection, so the collection services get as far as their permission check. */
const FORMS = 'forms'

const PLUGIN_SERVICE = 'a shared service plugins call after their own checks (decision 0010; said in its comment)'
const PLUGIN_CONTEXT = 'only works with the context SHADE gave a plugin\'s code, and refuses any other'
const PROTECTION = 'the API\'s request protection (rate limits, idempotency keys), before anyone is known'
const PLUGIN_LOADER = 'the plugin loader\'s own reads, at start and when plugins change'
const SERVER_START = 'builds a part of the server at start'
const SETTLED = 'a read inside services that checked already (the settings, the paths registry, the plugin catalog)'
const CORE_WORK = 'core\'s own work outside a request (a job or the server), with the system\'s context'

export const SERVICE_ACCESS: Readonly<Record<string, ServiceAccess>> = {
  // Permission checks first.
  addToRelease: checks(),
  assertPluginAdmin: checks(),
  checkAlerts: checks(),
  capabilityStates: checks('weather'),
  checkSandboxPackage: checks(),
  connectFormPlugin: checks(),
  countUnreadFormSubmissions: checks(),
  createApiToken: checks(),
  createCustomRole: checks(),
  createEntry: checks(FORMS),
  createFrontend: checks(),
  createRelease: checks(),
  createSchedule: checks({ target: { type: 'entry', collection: FORMS, id: ID }, action: 'publish', date: '2030-01-01', time: '12:00' }),
  createUser: checks(),
  cropMedia: checks(),
  dataSourceShape: checks(),
  deleteCustomRole: checks(),
  deleteEntry: checks(FORMS, ID),
  deleteFormSubmission: checks(),
  deleteFormSubmissions: checks(),
  deleteFrontend: checks(),
  deleteMedia: checks(),
  deletePluginBackup: checks(),
  deleteRelease: checks(),
  deleteUser: checks(),
  deleteVisitor: checks(),
  disconnectFormPlugin: checks(),
  erasePersonalData: checks(),
  exportFormSubmissions: checks(),
  exportPluginData: checks(),
  exportUntrustedPluginData: checks(),
  findPersonalData: checks(),
  getAlertRules: checks(),
  getEmailSettings: checks(),
  getEntry: checks(FORMS, ID),
  getEntryVersion: checks(FORMS, ID, ID),
  getLanguages: checks(),
  getMedia: checks(),
  getMediaUsage: checks(),
  getPaymentSettings: checks(),
  getPluginBackup: checks(),
  getPluginImpact: checks(),
  getPublicEntry: checks(FORMS, ID),
  getPublicMedia: checks(),
  getPublicMediaById: checks(),
  getPublicSettings: checks(),
  getPublicSite: checks(),
  getRelease: checks(),
  getRetention: checks(),
  getSettings: checks(),
  getSingleton: checks(FORMS),
  getUntrustedPluginPage: checks(),
  getUntrustedPluginSettings: checks(),
  getVisitorAccountSettings: checks(),
  giveVisitorGroup: checks(),
  inspectPluginPackage: checks(),
  installSandboxPackage: checks(),
  installPluginPackage: checks(),
  instanceTrust: checks({ trustedPluginKeys: [], pluginApprovals: false, devPlugins: [] }),
  listAiChanges: checks(),
  listAlerts: checks(),
  listApiTokens: checks(),
  listAssignableActions: checks(),
  listAudit: checks(),
  listAuditActions: checks(),
  listBlockTypes: checks(),
  listCustomRoles: checks(),
  listDataSources: checks(),
  listEmailLog: checks(),
  listEntries: checks(FORMS),
  listEntryVersions: checks(FORMS, ID),
  listErrors: checks(),
  listFormPlugins: checks(),
  listFormSubmissions: checks(),
  listFrontends: checks(),
  listMedia: checks(),
  listPayments: checks(),
  listPluginBackups: checks(),
  listPluginPackages: checks(),
  listPlugins: checks(),
  listPublicBlockTypes: checks(),
  listPublicEntries: checks(FORMS),
  listReleases: checks(),
  listReviewRequests: checks({ collection: FORMS, id: ID }),
  listSchedules: checks({ type: 'entry', collection: FORMS, id: ID }),
  listSubmissionForms: checks(),
  listUpcomingSchedules: checks(),
  listUntrustedPluginPages: checks(),
  listUsers: checks(),
  listVisitorGroupOptions: checks(),
  listVisitorMemberships: checks(),
  listVisitors: checks(),
  markFormSubmission: checks(),
  pluginPackagesSite: checks(),
  previewPurge: checks(),
  publishEntry: checks(FORMS, ID),
  publishRelease: checks(),
  purgeExpired: checks(),
  readContext: checks(),
  readPluginModel: checks(),
  releaseOfItem: checks(),
  removeFromRelease: checks(),
  removePluginPackage: checks(),
  removeUntrustedPlugin: checks(),
  replaceMedia: checks(),
  requestRestart: checks(),
  resendFormSubmission: checks(),
  resendVisitorConfirmation: checks(),
  resetTwoFactor: checks(),
  resolveDataSource: checks(),
  restoreEntryVersion: checks(FORMS, ID, ID),
  retryEmails: checks(),
  revertAiChange: checks(ID, { collection: FORMS }),
  revokeApiToken: checks(),
  runAsReader: checks(),
  saveEntry: checks(FORMS, ID),
  saveUntrustedPluginPage: checks(),
  sendInvitation: checks(),
  sendTestEmail: checks(),
  sendVisitorPasswordLink: checks(),
  setErrorResolved: checks(),
  setOptionalCapability: checks('weather', 'kv', { on: true }),
  setPluginEnabled: checks(),
  signOutVisitor: checks(),
  submitForReview: checks({ collection: FORMS, id: ID }),
  switchPlugin: checks(),
  takeVisitorGroup: checks(),
  turnOffPlugin: checks(),
  uninstallPlugin: checks(),
  unpublishEntry: checks(FORMS, ID),
  updateAlertRules: checks(),
  updateCustomRole: checks(),
  updateEmailSettings: checks(),
  updateFrontend: checks(),
  updateMedia: checks(),
  updatePaymentSettings: checks(),
  updatePluginSettings: checks(),
  updateRelease: checks(),
  updateRetention: checks(),
  updateSettings: checks(),
  updateUntrustedPluginSettings: checks(),
  updateUser: checks(),
  updateVisitor: checks(),
  updateVisitorAccountSettings: checks(),
  uploadMedia: checks(),

  // The signed-in editor's own account, or what they see filtered by their rights.
  backgroundWorkStatus: signedIn({ here: false }),
  changePassword: signedIn(),
  confirmTwoFactor: signedIn(),
  countReviewQueue: signedIn(),
  createPreviewToken: signedIn(),
  disableTwoFactor: signedIn(),
  getCurrentUser: signedIn(),
  getReviewQueue: signedIn(),
  getSwitches: signedIn(),
  listEnabledPlugins: signedIn(),
  pluginPackageFile: signedIn(),
  pluginPackagesAdmin: signedIn(),
  reportPluginPartError: signedIn(),
  requestEmailChange: signedIn(),
  setOwnLocale: signedIn(),
  startTwoFactor: signedIn(),
  updateOwnProfile: signedIn(),

  // Refused for their own reasons.
  exportOwnPersonalData: refuses('UNAUTHORIZED', undefined, 'a visitor\'s own data: refused unless its visitor is signed in with a confirmed address', [null]),
  getPluginSettings: refuses('FORBIDDEN', 'FORBIDDEN', 'a plugin\'s settings, for that plugin\'s own code only (decision 0009)'),

  // The target decides the permission.
  approveReview: readsFirst('the review request\'s collection decides the permission'),
  cancelSchedule: readsFirst('the schedule\'s target decides the permission'),
  sendBackReview: readsFirst('the review request\'s collection decides the permission'),
  withdrawReview: readsFirst('the review request\'s collection decides the permission, and its submitter may withdraw it'),

  // No actor, on purpose.
  addressTitles: open('the titles of published addresses only, which the site shows anyway'),
  adminFrameOrigins: open(CORE_WORK),
  assertCapability: open('refuses the context of a plugin what its capabilities leave out (decision 0008); core contexts pass'),
  assignVisitorGroup: open(PLUGIN_CONTEXT),
  assignVisitorGroupAs: open(`${PLUGIN_CONTEXT}, for the visitor of its request (decision 0011)`),
  availableSlots: open(PLUGIN_SERVICE),
  cancelBooking: open(PLUGIN_SERVICE),
  cancelPayment: open(PLUGIN_SERVICE),
  confirmEmailChange: open('the link in the email is the proof (rate limited by the API)'),
  createCheckout: open(PLUGIN_SERVICE),
  deleteOrphanedFiles: open(CORE_WORK),
  deliverMissedPaymentStatuses: open(CORE_WORK),
  ensureCalendar: open(PLUGIN_SERVICE),
  entryPaths: open('the paths of published entries only, which the site shows anyway'),
  followPublicPaths: open('runs inside a service that checked already, as the system'),
  handlePaymentWebhook: open('the provider\'s webhook names a payment, which is fetched again from the provider'),
  hasCapability: open('a plugin asks whether it has a capability now (decision 0008): a yes or no about itself'),
  pluginSiteParts: open('runs inside getPublicSite, after its site.read check'),
  publicAddresses: open('published addresses only, which the site shows anyway'),
  readPreviewToken: open(PLUGIN_CONTEXT),
  recordError: open('the error log\'s capture points (decision 0019): records, never shows'),
  refundPayment: open(PLUGIN_SERVICE),
  reportError: open(PLUGIN_CONTEXT),
  reportMissingWorker: open(CORE_WORK),
  reportSiteError: open('the site\'s browser errors (decision 0019): the API allows the site\'s origin only, rate limited'),
  requestPasswordReset: open('signing in: anonymous by definition, the answer never says whether an account exists'),
  requestRebuild: open(PLUGIN_CONTEXT),
  reserveSlot: open(PLUGIN_SERVICE),
  resetPasswordWithLink: open('the link in the email is the proof (rate limited by the API)'),
  resolveApiToken: open('finds who is calling: the token is the proof'),
  resolveSession: open('finds who is calling: the session cookie is the proof'),
  runDueSchedules: open(`${CORE_WORK}; each schedule runs as the editor who made it, checked again`),
  sendEmail: open(PLUGIN_SERVICE),
  sendVisitorMail: open('Better Auth\'s visitor emails (confirm, reset), sent by SHADE itself'),
  signIn: open('signing in: anonymous by definition'),
  signOut: open('ends the session its cookie names, whoever holds it'),
  stopUntrustedPlugin: open(`${CORE_WORK}: the sandbox stops a plugin that crashes`),
  submitForm: open('the site\'s visitors send published forms (rate limited by the API)'),
  updateCalendar: open(PLUGIN_SERVICE),
  verifyTwoFactor: open('signing in: the short-lived cookie from signIn is the proof'),

  // Context helpers: not services, they return a marked copy of the context and read nothing.
  actAsPlugin: open('not a service: marks the context as its plugin\'s own work (decision 0008); reads nothing'),
  asPlugin: open('not a service: marks the context as a plugin\'s; reads nothing'),
  asPluginItself: open('not a service: marks the context as a plugin acting as itself; reads nothing'),
  visitorRouteContext: open('not a service: binds the visitor of a visitor route to the context; reads nothing'),

  // A database and no actor: they cannot check one, so every caller has checked before (or is SHADE itself).
  abandonIdempotent: internal(PROTECTION),
  alertsJob: internal(CORE_WORK),
  allowedHostsOf: internal('the sandbox\'s egress check reads which hosts an untrusted plugin may call'),
  capabilityActive: internal('whether a plugin has a capability now, read by the dispatcher before a route of the plugin; a yes or no'),
  countPermissionRefusal: internal('the error log counts refusals where they happen (decision 0019): writes a counter, shows nothing'),
  countPluginRefusal: internal('the error log counts refusals where they happen (decision 0019): writes a counter, shows nothing'),
  createDeployTrigger: internal(SERVER_START),
  createEditorAuth: internal(SERVER_START),
  createVisitorAuth: internal(SERVER_START),
  deployFrontends: internal('the deploy trigger calls it with each rebuild, after the rebuild\'s own check'),
  finishIdempotent: internal(PROTECTION),
  frontendOrigins: internal('the visitor routes\' CORS allow-list; never sent out'),
  getPaymentById: internal('a payment for its plugin, which checks its own permission first (decisions 0009 and 0010; said in its comment)'),
  hasPublicAddress: internal(SETTLED),
  hitRateLimit: internal(PROTECTION),
  isEmailConfigured: internal('whether email is set up: a yes or no, no data'),
  isPaymentsConfigured: internal('whether payments are set up: a yes or no, no data'),
  isSitePath: internal(SETTLED),
  isVisitorAccountsOn: internal('whether visitor accounts are on: a yes or no, no data'),
  itemPathsOf: internal(SETTLED),
  languageGroups: internal(SETTLED),
  latestRestartRequest: internal(PLUGIN_LOADER),
  listUntrustedPluginRows: internal(PLUGIN_LOADER),
  loadCustomRoles: internal('loads the custom roles into the permission checks, at start and after a change'),
  pluginInfo: internal(SETTLED),
  pluginPackagesForStart: internal(PLUGIN_LOADER),
  publicLanguage: internal(SETTLED),
  readLanguages: internal(SETTLED),
  needCapability: internal('the sandbox bridge checks each call of an untrusted plugin against its capabilities (decision 0008); refuses, never shows'),
  readPluginSettings: internal('core\'s own read of a plugin\'s settings (its webhook secret); plugins use getPluginSettings'),
  readSiteSettings: internal(SETTLED),
  recordAudit: internal('writes the audit entry inside a service that checked already (every service records one)'),
  refreshPluginSwitch: internal(PLUGIN_LOADER),
  sandboxCall: internal('the sandbox bridge, authenticated by its per-start secret; each method checks the plugin\'s consented capabilities, and content is read as the most limited role'),
  schedulesJob: internal(CORE_WORK),
  startIdempotent: internal(PROTECTION),
  untrustedPluginsVersion: internal(PLUGIN_LOADER),
  untrustedSwitchState: internal(PLUGIN_LOADER),
  versionsAwaitingPublish: internal('the version ids a release, schedule or review holds for an entry, read by a plugin\'s save inside its own checked service (decision 0013); ids only, no content'),
  visitorGroupsFor: internal('a visitor\'s groups for a plugin, read by a visitor route that knows its visitor already (decision 0011)')
}
