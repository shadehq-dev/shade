import type { Hono } from 'hono'
import type { Config } from '../config.ts'
import * as about from '../http/controllers/about.ts'
import * as ai from '../http/controllers/ai.ts'
import * as auth from '../http/controllers/auth.ts'
import * as collections from '../http/controllers/collections.ts'
import * as dataMigrations from '../http/controllers/data-migrations.ts'
import * as email from '../http/controllers/email.ts'
import * as errors from '../http/controllers/errors.ts'
import * as health from '../http/controllers/health.ts'
import * as systemStatus from '../http/controllers/status.ts'
import * as webhooks from '../http/controllers/webhooks.ts'
import * as media from '../http/controllers/media.ts'
import * as moduleCatalog from '../http/controllers/module-catalog.ts'
import * as moduleSetup from '../http/controllers/module-setup.ts'
import * as moduleFlavours from '../http/controllers/module-flavours.ts'
import * as firstRun from '../http/controllers/first-run.ts'
import { moduleBodyLimit, moduleDispatcher } from '../http/controllers/modules.ts'
import { entityRoutes } from '@shadestack/core/services'
import { rawBody } from '../http/input.ts'
import * as presence from '../http/controllers/presence.ts'
import * as consent from '../http/controllers/consent.ts'
import * as privacy from '../http/controllers/privacy.ts'
import * as locations from '../http/controllers/locations.ts'
import * as tax from '../http/controllers/tax.ts'
import * as modulePackages from '../http/controllers/module-packages.ts'
import * as moduleApprovals from '../http/controllers/module-approvals.ts'
import * as outboundCalls from '../http/controllers/outbound-calls.ts'
import * as moduleOAuth from '../http/controllers/module-oauth.ts'
import * as untrustedModules from '../http/controllers/untrusted-modules.ts'
import * as moduleCapabilities from '../http/controllers/module-capabilities.ts'
import * as moduleTrust from '../http/controllers/module-trust.ts'
import * as installedModuleHealth from '../http/controllers/installed-module-health.ts'
import * as moduleHealth from '../http/controllers/module-health.ts'
import * as outsideServices from '../http/controllers/outside-services.ts'
import * as moduleProcesses from '../http/controllers/module-processes.ts'
import * as backups from '../http/controllers/backups.ts'
import * as upgrades from '../http/controllers/upgrades.ts'
import * as channels from '../http/controllers/channels.ts'
import * as takeData from '../http/controllers/take-data.ts'
import * as retention from '../http/controllers/retention.ts'
import * as dashboard from '../http/controllers/dashboard.ts'
import * as frontends from '../http/controllers/frontends.ts'
import * as previews from '../http/controllers/previews.ts'
import * as purgeTargets from '../http/controllers/purge-targets.ts'
import * as groups from '../http/controllers/groups.ts'
import * as roles from '../http/controllers/roles.ts'
import * as search from '../http/controllers/search.ts'
import * as programs from '../http/controllers/programs.ts'
import * as settings from '../http/controllers/settings.ts'
import * as team from '../http/controllers/team.ts'
import * as trash from '../http/controllers/trash.ts'
import * as accounts from '../http/controllers/accounts.ts'
import * as organisations from '../http/controllers/organisations.ts'
import { reloadsSandbox } from '../http/middleware/sandbox.ts'
import type { AppEnv, Ctx } from '../http/env.ts'
import { withSession, withToken } from '../http/middleware/auth.ts'
import { defaultBodyLimit } from '../http/middleware/body-limit.ts'
import { moduleOn } from '../http/middleware/modules.ts'
import { sameOrigin } from '../http/middleware/origin.ts'
import { LIMITS } from '../http/limits.ts'
import { rateLimit } from '../http/middleware/protection.ts'
import { routes } from '../http/router.ts'

/**
 * The editors' API (admin role): the admin screens call these with the session cookie. Changes sent from another
 * site are refused first (CSRF, login CSRF), then `ctx` is set from the session; services decide what a missing
 * actor may do (sign-in accepts it, everything else answers 401). Every group starts with the body size limit.
 *
 * Two kinds of group (decision 0010 point 14): `api` also takes an automation token (`Authorization: Bearer`), which
 * acts as its owner within its actions; `personal` takes the session only and refuses any `Authorization` header:
 * signing in and a person's own account, the team, roles and tokens, accounts' accounts, the client's programs,
 * module packages and approvals (code that runs trusted), bulk exports (a module's data:
 * no bulk export for a token), removing a module, and the email settings (where password links go). A new route joins the group it belongs to. A group of an optional
 * core feature (webhooks) starts with `moduleOn`: its routes answer 404 while the feature is off (decision 0003 point 20).
 */
export function apiRoutes(app: Hono<AppEnv>, config: Config): void {
  const limit = defaultBodyLimit(config)
  const browser = sameOrigin({ origin: config.adminUrl })
  const api = routes(app, { prefix: '/api', middleware: [limit, browser, withSession({ tokens: true })] })
  const personal = routes(app, { prefix: '/api', middleware: [limit, browser, withSession()] })

  // Signing in and the editor's own account.
  personal.post('/auth/login', auth.login)
    .post('/auth/two-factor', auth.twoFactor)
    // The owner's account, only while no team member exists and only on the admin's own address.
    .get('/auth/owner-setup', auth.ownerSetup)
    .post('/auth/owner-setup', auth.createOwnerAccount)
    .post('/auth/forgot-password', auth.forgotPassword)
    .post('/auth/reset-password', auth.resetPassword)
    .post('/auth/confirm-email', auth.confirmEmail)
    .post('/auth/logout', auth.logout)
    .get('/auth/me', auth.me)
    .get('/auth/providers', auth.oidcProviders)
    .post('/auth/oidc/:provider', auth.startOidc)
    .on(['GET', 'POST'], '/auth/*', auth.betterAuth)
    .put('/me/locale', auth.setLocale)
    .get('/me/appearance', settings.appearance)
    .put('/me/appearance', settings.saveOwnAppearance)
    .get('/me/pinned-pages', team.pinnedPages)
    .put('/me/pinned-pages', team.savePinnedPages)
    .put('/me/profile', auth.updateProfile)
    .post('/me/email', auth.changeEmail)
    .post('/me/password', auth.updatePassword)
    .post('/me/two-factor/start', auth.startTwoFactorSetup)
    .post('/me/two-factor/confirm', auth.confirmTwoFactorSetup)
    .post('/me/two-factor/disable', auth.disableTwoFactorSetup)
    .post('/me/passkeys/allow', auth.allowPasskey)

  // The team and API tokens.
  personal.get('/team', team.index)
    .get('/team/roles', team.givableRoles)
    .get('/team/sign-in', team.signInProviders)
    .post('/team', team.store)
    .patch('/team/:id', team.update)
    .delete('/team/:id', team.destroy)
    .post('/team/:id/invite', team.invite)
    .post('/team/:id/reset-two-factor', team.resetTwoFactorFor)
    .get('/tokens', team.tokens)
    .get('/tokens/actions', team.automationActions)
    .get('/tokens/:id/requests', team.tokenRequests)
    .post('/tokens', team.storeToken)
    .delete('/tokens/:id', team.revokeToken)

  // The audit log.
  api.get('/audit', team.audit)
    .get('/audit/actions', team.auditActions)

  // Team groups (decision 0010 point 19), and the groups of an entry: admins only.
  personal.get('/team/groups', groups.index)
    .post('/team/groups', groups.store)
    .patch('/team/groups/:id', groups.update)
    .delete('/team/groups/:id', groups.destroy)
    .get('/collections/:slug/:id/groups', collections.groups)
    .put('/collections/:slug/:id/groups', collections.setGroups)

  // Core previews (C14): a team member signed in makes a preview or share link of an entry, or revokes a share; never with a token.
  personal.post('/collections/:slug/:id/preview', previews.entry)
    .delete('/previews/shares/:id', previews.revoke)

  // Roles (decision 0010, decision 0010): custom and module roles, the built-in ones read only, and "why can't they".
  personal.get('/roles', roles.index)
    .get('/roles/actions', roles.actions)
    .get('/roles/built-in', roles.builtIn)
    .get('/roles/why', roles.why)
    .post('/roles', roles.store)
    .put('/roles/:key', roles.update)
    .delete('/roles/:key', roles.destroy)

  // Settings, languages, data sources. (A website's theme, layout previews, builds, pages and redirects
  // are the website module's routes since decision 0012.)
  api.get('/settings', settings.show)
    .get('/settings/public', settings.publicSettings)
    .patch('/settings', settings.update)
    .put('/settings/appearance', settings.saveTeamAppearance)
    .get('/settings/usage', settings.usage)
    .get('/settings/modules', settings.modules)
    .put('/settings/modules/:name', settings.switchModule)
    .post('/settings/modules/:name/resume', settings.resumeModule)
    .get('/languages', settings.languages)
  // The places of the business (decision 0002 point 21.3): read with settings.read, changed with settings.update.
  api.group({ prefix: '/locations' }, group => group
    .get('', locations.index)
    .post('', locations.store)
    .put('/:id', locations.update)
    .delete('/:id', locations.destroy))
  // VAT (decision 0002 point 21.6): the business's rates and the VIES switch (settings.update), the One-Stop-Shop report (settings.read).
  api.group({ prefix: '/tax' }, group => group
    .get('/rates', tax.rates)
    .put('/rates', tax.setRate)
    .put('/vies', tax.setVies)
    .get('/oss', tax.oss))
  // Maintenance mode (decision 0004 point 14): the banner and Settings read it; only an admin switches it, never with a token.
  personal.get('/maintenance', settings.maintenance)
    .put('/maintenance', settings.switchMaintenance)

  // The admin's search palette over the entries (decision 0012 point 12), and building the search index again
  // (decision 0008 point 12.4): its button and progress in Settings, admins only.
  api.group({ prefix: '/search', middleware: [moduleOn('search')] }, group => group
    .get('/entries', search.entries)
    .get('/rebuild', search.rebuildStatus)
    .post('/rebuild', search.rebuild))

  // Frontends besides SHADE's own site (decision 0016).
  api.get('/frontends', frontends.index)
    .post('/frontends', frontends.store)
    .put('/frontends/:id', frontends.update)
    .delete('/frontends/:id', frontends.destroy)
  // Purging the caches in front of what SHADE serves (decision 0016 point 11): admins add, test and remove targets;
  // Clear cache now for those who may rebuild.
  api.get('/purge-targets', purgeTargets.index)
    .post('/purge-targets', purgeTargets.store)
    .post('/purge-targets/clear', purgeTargets.clear)
    .post('/purge-targets/:id/test', purgeTargets.test)
    .delete('/purge-targets/:id', purgeTargets.destroy)
  // A frontend's builder reports a build with a build token (decision 0016 point 11.2), as the website's builder does.
  routes(app, { prefix: '/api/frontends', middleware: [limit, browser, withToken('content'), rateLimit(LIMITS.buildReport)] })
    .post('/:id/builds/report', purgeTargets.report)

  // Core previews (C14): the frontends that preview, and the share links of an entry.
  api.get('/previews/frontends', previews.frontends)
    .get('/collections/:slug/:id/preview-shares', previews.entryShares)

  // AI changes: 404 while the ai module is switched off (RS9h).
  api.group({ prefix: '/ai-changes', middleware: [moduleOn('ai')] }, group => group
    .get('', ai.changes)
    .get('/count', ai.count)
    .get('/inbox', ai.inbox)
    .post('/:versionId/revert', ai.revert))

  api.group({ prefix: '/media' }, group => group
    .get('', media.index)
    .get('/:id', media.show)
    .patch('/:id', media.update)
    .delete('/:id', media.destroy)
    .get('/:id/usage', media.usage)
    .post('/:id/crop', media.crop))

  // Sandbox packages (up to 1 MB) to check and install: the same checks, with their own size limit.
  routes(app, { prefix: '/api/packages/untrusted', middleware: [browser, withSession()] })
    .post('/check', untrustedModules.fileLimit, untrustedModules.check)
    .post('', untrustedModules.fileLimit, reloadsSandbox(() => 'installing an untrusted module'), untrustedModules.install)

  // Server packages (up to 10 MB; decision 0011): the same checks, with their own size limit.
  routes(app, { prefix: '/api/packages/server', middleware: [browser, withSession()] })
    .post('/check', modulePackages.fileLimit, modulePackages.check)
    .post('', modulePackages.fileLimit, modulePackages.install)
    // Several at once, under one consent and one restart (batch UP2).
    .post('/batch/check', modulePackages.filesLimit, modulePackages.checkMany)
    .post('/batch', modulePackages.filesLimit, modulePackages.installMany)

  // Server packages for an admin to approve (decision 0011 point 6), only while the operator switched approvals on
  // (SHADE_PACKAGE_APPROVAL): otherwise none of /api/packages/approvals exists. Uploads have the server packages' limit.
  if (config.moduleApprovals) {
    routes(app, { prefix: '/api/packages/approvals', middleware: [browser, withSession()] })
      .post('', modulePackages.fileLimit, moduleApprovals.store)
  }

  // The uploads: the same checks, with their own larger size limits instead of the default one.
  routes(app, { prefix: '/api/media', middleware: [browser, withSession({ tokens: true })] })
    .post('', media.uploadLimit, media.store)
    .post('/:id/replace', media.replaceLimit, media.replace)

  api.group({ prefix: '/collections/:slug' }, group => group
    .get('', collections.index)
    .post('', collections.store)
    .get('/singleton', collections.singleton)
    .get('/:id', collections.show)
    .get('/:id/referrers', collections.referrers)
    .put('/:id', collections.update)
    // Patch (RS5b): only the fields sent change, beside the full replace above.
    .patch('/:id', collections.patch)
    .delete('/:id', collections.destroy)
    .post('/:id/publish', collections.publish)
    .post('/:id/unpublish', collections.unpublish)
    .get('/:id/versions', collections.versions)
    .get('/:id/versions/:versionId', collections.version)
    .get('/:id/versions/:versionId/changes', collections.versionChanges)
    .post('/:id/versions/:versionId/restore', collections.restoreVersion))

  // The generated routes of the registered record entities (RS5b): `/api/<module>/<entity>`, mounted from the
  // registry (`entityRoutes`), each served by its generated service on the module's own handle. The query arrives as
  // one string per name (`c.req.query()`): `queries()` would hand the route's schema an array per name, which its
  // `where`/`search`/`sort`/`trashed` refuse.
  for (const route of entityRoutes()) {
    api.on([route.method], route.path, async (c: Ctx) => {
      const answer = await route.run(c.var.ctx, { params: c.req.param(), query: c.req.query(), body: await rawBody(c) })
      if (route.method === 'DELETE') return c.body(null, 204)
      return c.json(answer, route.method === 'POST' ? 201 : 200)
    })
  }

  // Who else has an entry open (decision 0014 point 11): team members' sessions only, never a token, read without
  // extending them (an open editor sends these by itself); part of the realtime feature, so not found while it is off.
  routes(app, { prefix: '/api/collections/:slug/:id/presence', middleware: [moduleOn('realtime'), limit, browser, withSession({ background: true })] })
    .get('', presence.show)
    .post('', presence.heartbeatLimit, presence.heartbeat)
    .delete('', presence.leave)

  // The trash (decision 0008 point 14): deleting an entry or a media item above moves it here.
  api.group({ prefix: '/trash' }, group => group
    .get('', trash.index)
    .delete('', trash.empty)
    .post('/entries/:slug/:id/restore', trash.restoreEntryAction)
    .delete('/entries/:slug/:id', trash.purgeEntryAction)
    .post('/media/:id/restore', trash.restoreMediaAction)
    .delete('/media/:id', trash.purgeMediaAction))

  // Managing modules (cleanup step 7b): the areas under `/api/packages`, whose names no module may take
  // (`reservedNames`), so they never meet a module's own routes (`/api/packages/<name>/*`, below).
  // Untrusted modules (decision 0011), under the area's name `untrusted`.
  api.group({ prefix: '/packages/untrusted' }, group => group
    .get('/settings', untrustedModules.settings)
    .put('/settings', untrustedModules.updateSettings)
    .get('/pages', untrustedModules.pages)
    .get('/:name/pages/:slug', untrustedModules.page)
    .put('/:name/pages/:slug', untrustedModules.savePage))
  // Removing one and exporting its data: session only, never a token (decision 0010 point 14).
  personal.group({ prefix: '/packages/untrusted' }, group => group
    .post('/:name/remove', reloadsSandbox(c => `removing ${c.req.param('name')}`), untrustedModules.remove)
    .get('/:name/export', untrustedModules.exportData))

  // Modules' OAuth2 connections (decision 0002 point 9.9, batch C2): session only, never a token, since a connection
  // is bound to the session that started it. The callback is the instance's one redirect address.
  personal.group({ prefix: '/packages/oauth' }, group => group
    .get('/callback', moduleOAuth.callback)
    .get('/:plugin', moduleOAuth.index)
    .post('/:plugin/:provider/start', moduleOAuth.start)
    .delete('/:plugin/:provider/:account', moduleOAuth.disconnect))

  // Server packages (decision 0011), the restart they need and their compiled admin files (roadmap 15.3).
  personal.group({ prefix: '/packages/server' }, group => group
    .get('', modulePackages.index)
    .get('/admin', modulePackages.admin)
    .post('/restart', modulePackages.restart)
    .delete('/:name', modulePackages.destroy)
    // The version kept to switch back (or forward) to (batch UP2), before the admin files' route.
    .get('/:name/kept', modulePackages.kept)
    .post('/:name/kept', modulePackages.switchKept)
    .get('/:name/:version/*', modulePackages.file))

  // The first-run step's API from the catalogue's signed index (decision 0011 point 10, amended by RS6c: the reader
  // moved from `purposes.json` to the signed `index.json`; the dashboard step that read it is gone, RS6d builds the
  // first run on the owner link): the flavours and packages, a package's file for the usual install routes, ending the step.
  personal.group({ prefix: '/packages/setup' }, group => group
    .get('', moduleSetup.show)
    .get('/packages/:name', moduleSetup.file)
    .post('/finish', moduleSetup.finish))

  // The flavour install pipeline (decision 0019 points 5.5 and 15.7, batch RS6c): install one flavour from the
  // catalogue — its packages through the upload's path, its modules switched on, then a restart.
  personal.group({ prefix: '/packages/flavours' }, group => group
    .post('/install', moduleFlavours.install)
    // RS6f: the sample content per flavour — import the flavour's signed sample file, see what is in place, remove it in one action.
    .post('/sample', moduleFlavours.sample)
    .get('/sample', moduleFlavours.sampleState)
    .post('/sample/remove', moduleFlavours.removeSample))

  // The first run on the owner link (decision 0019 point 5.5, batch RS6d): the language first, then one flavour
  // through the pipeline above, with the sample content checkbox (RS6f); null once the step is done.
  personal.group({ prefix: '/packages/first-run' }, group => group
    .get('', firstRun.show)
    .post('', firstRun.choose))

  // Each module's capabilities (decision 0011): their states, and an admin's switch of an optional one.
  api.group({ prefix: '/packages/capabilities' }, group => group
    .get('/:name', moduleCapabilities.show)
    .put('/:name/:capability', moduleCapabilities.update))

  // The approval flow (decision 0011 point 6): pending packages and their checks, signing in again, approving,
  // discarding and revoking. Only while the operator switched approvals on.
  if (config.moduleApprovals) {
    personal.group({ prefix: '/packages/approvals' }, group => group
      .get('', moduleApprovals.index)
      .post('/reauthenticate/options', moduleApprovals.passkeyOptions)
      .post('/reauthenticate', moduleApprovals.reauthenticate)
      .get('/:name', moduleApprovals.show)
      .post('/:name/approve', moduleApprovals.approve)
      .post('/:name/discard', moduleApprovals.discard)
      .delete('/:id', moduleApprovals.revoke))
  }

  // The instance's trust (decision 0011): its trusted keys, approvals, untrusted modules allowed, and counts.
  api.get('/packages/trust', moduleTrust.show)

  // Modules' processes (decision 0013 point 12): their state on every worker, and an admin's Restart.
  api.group({ prefix: '/packages/processes' }, group => group
    .get('', moduleProcesses.index)
    .post('/:name/:process/restart', moduleProcesses.restart))

  // Modules' health (decision 0013 point 19): what SHADE measured beside each module's own check.
  api.get('/packages/health', installedModuleHealth.index)

  // Modules' calls out and the limits on them (decision 0011 point 13): the use beside the breakers, and an admin's tighter limit.
  api.group({ prefix: '/packages/outbound' }, group => group
    .get('', outboundCalls.index)
    .put('', outboundCalls.update))

  // The modules' health and pausing (decision 0003 point 20.6).
  api.get('/modules/health', moduleHealth.index)
  // The background data migrations (decision 0004 point 6.1): their progress on Settings, with Pause, Resume and Retry.
  api.get('/data-migrations', dataMigrations.index)
    .post('/data-migrations/:id/pause', dataMigrations.pause)
    .post('/data-migrations/:id/resume', dataMigrations.resume)
    .post('/data-migrations/:id/retry', dataMigrations.retry)

  // The outside services SHADE stopped calling for a while, and "Try now" (decision 0018 point 13.10).
  api.get('/outside-services', outsideServices.index)
    .post('/outside-services/retry', outsideServices.retry)

  // The client's programs (decision 0006 point 2): declarations, approving one after signing in again, and revoking; with a
  // host, starting and stopping them there, and their logs and metrics.
  personal.group({ prefix: '/programs', middleware: [moduleOn('programs')] }, group => group
    .get('', programs.index)
    .get('/host', programs.host)
    .post('', programs.store)
    .get('/approve/factors', programs.factors)
    .post('/approve/options', programs.passkeyOptions)
    .post('/:name/approve', programs.approve)
    .post('/:name/revoke', programs.revoke)
    .post('/:name/start', programs.start)
    .post('/:name/stop', programs.stop)
    .get('/:name/logs', programs.logs)
    .get('/:name/metrics', programs.metrics))

  // The Modules page: every module, its switch and settings, turning off and backups (decision 0011).
  api.group({ prefix: '/packages/catalog' }, group => group
    .get('', moduleCatalog.index)
    .get('/switches', moduleCatalog.switches)
    .get('/backups', moduleCatalog.backups)
    .get('/backups/:id', moduleCatalog.backup)
    .delete('/backups/:id', moduleCatalog.destroyBackup)
    .put('/:name/enabled', reloadsSandbox(c => `switching ${c.req.param('name')}`), moduleCatalog.setEnabled)
    .put('/:name/settings', moduleCatalog.updateSettings)
    .get('/:name/impact', moduleCatalog.impact)
    .post('/:name/turn-off', reloadsSandbox(c => `turning ${c.req.param('name')} off`), moduleCatalog.turnOff))
  // Exporting a module's data and uninstalling it: session only, never a token (decision 0010 point 14).
  personal.group({ prefix: '/packages/catalog' }, group => group
    .get('/:name/export', moduleCatalog.exportData)
    .post('/:name/uninstall', moduleCatalog.uninstall))

  // Changing the email settings decides where password links go: session only, never a token (decision 0010 point 14).
  personal.put('/email/settings', email.updateSettings)
  api.get('/email/settings', email.settings)
    .post('/email/test', email.test)
    .get('/email/log', email.log)
    .get('/email/suppressions', email.suppressions)
    .post('/email/suppressions', email.block)
    .delete('/email/suppressions/:id', email.unblock)
    .get('/email/lists', email.lists)
    .get('/email/lists/:plugin/:list', email.subscribers)
    .post('/email/webhook/renew', email.renewWebhook)
    .get('/email/templates', email.templates)
    .post('/email/templates/:id/test', email.testTemplate)
  // The wording of core's emails, a reset or sign-in link's among them: session only, never a token (decision 0010 point 14).
  personal.put('/email/templates/:id/:language', email.updateTemplate)
    .delete('/email/templates/:id/:language', email.resetTemplate)

  // Accounts' own admin routes: 404 while the accounts module is switched off (RS9h).
  personal.group({ prefix: '/accounts', middleware: [moduleOn('accounts')] }, group => group
    .get('/settings', accounts.settings)
    .put('/settings', accounts.updateSettings)
    .get('', accounts.index)
    .get('/roles', accounts.roleOptions)
    .patch('/:id', accounts.update)
    .get('/:id/roles', accounts.roles)
    .post('/:id/roles', accounts.giveRole)
    .delete('/:id/roles/:membership', accounts.takeRole)
    .post('/:id/resend-confirmation', accounts.resendConfirmation)
    .post('/:id/password-link', accounts.sendPasswordLink)
    .post('/:id/sign-out', accounts.signOut)
    .get('/:id/organisations', organisations.ofAccount)
    .delete('/:id', accounts.destroy))

  // Organisations (decision 0009 point 28): session only, as the accounts are.
  personal.group({ prefix: '/organisations', middleware: [moduleOn('accounts')] }, group => group
    .get('', organisations.index)
    .post('', organisations.create)
    .get('/:id', organisations.show)
    .patch('/:id', organisations.rename)
    .get('/:id/kept', organisations.kept)
    .delete('/:id', organisations.destroy)
    .post('/:id/invites', organisations.invite)
    .delete('/:id/invites/:invite', organisations.withdraw)
    .patch('/:id/members/:account', organisations.changeMember)
    .delete('/:id/members/:account', organisations.removeMemberOf))

  // Outgoing webhooks (decision 0013 point 16): the addresses events go to, and each one's delivery log.
  api.group({ prefix: '/webhooks', middleware: [moduleOn('webhooks')] }, group => group
    .get('/events', webhooks.events)
    .get('', webhooks.index)
    .post('', webhooks.store)
    .put('/:id', webhooks.update)
    .delete('/:id', webhooks.destroy)
    .get('/:id/deliveries', webhooks.deliveries)
    .post('/:id/deliveries/:delivery/resend', webhooks.resend))

  // Channels (decision 0013): the team's chats modules' messages go to, a test message, each one's delivery log.
  api.group({ prefix: '/channels', middleware: [moduleOn('channels')] }, group => group
    .get('/kinds', channels.kinds)
    .get('', channels.index)
    .post('', channels.store)
    .put('/:id', channels.update)
    .delete('/:id', channels.destroy)
    .post('/:id/test', channels.test)
    .get('/:id/deliveries', channels.deliveries)
    .post('/:id/deliveries/:delivery/resend', channels.resend))

  // Dashboard layouts (decision 0012 point 22): the signed-in team member's own, and the instance default.
  api.get('/dashboard/edited-lately', dashboard.editedLately)
    .get('/dashboard/layout', dashboard.show)
    .put('/dashboard/layout', dashboard.update)
    .delete('/dashboard/layout', dashboard.reset)

  api.get('/retention', retention.show)
    .patch('/retention', retention.update)
    .get('/retention/preview', retention.preview)
    .post('/retention/run', retention.run)

  // Session only (review F2): finding what is kept about a person is an export of their data, and erasing takes their
  // user account with it; neither is for a token, as no bulk export is (decision 0010 point 14).
  personal.post('/privacy/find', privacy.find)
    .post('/privacy/erase', privacy.erase)
    // Proof of consent (decision 0017 point 6): a visitor's receipts by the id their banner showed them, session only too.
    .post('/consent/receipts/find', moduleOn('consent'), consent.findReceipts)
    .post('/consent/receipts/erase', moduleOn('consent'), consent.eraseReceipts)
  // The banner configurations the site has had (admins).
  api.get('/consent/configurations', moduleOn('consent'), consent.configurations)

  // The error log and security alerts (decision 0018). Modules' admin parts that failed in an editor's browser
  // (decision 0018): any signed-in editor, 16 KB, 30 per account in ten minutes.
  api.post('/errors/module-parts', errors.reportLimit, errors.partLimit, errors.reportPart)
  api.get('/errors', errors.index)
    .put('/errors/:id/resolved', errors.resolve)
    .get('/errors/alerts', errors.alerts)
    .get('/errors/alert-rules', errors.alertRules)
    .patch('/errors/alert-rules', errors.updateRules)
    // The event bus's deliveries that gave up, and sending one again (decision 0014 point 4).
    .get('/errors/deliveries', errors.deliveries)
    .post('/errors/deliveries/:id/resend', errors.resendDelivery)
  // Whether a worker container answers (decision 0004 point 3): every admin screen asks.
  api.get('/health/worker', health.backgroundWork)
  // When the last good backup and restore rehearsal were (decision 0007 point 9.8): admins.
  api.get('/health/backups', health.backups)
  // The System status page (decision 0018 point 11.8): admins.
  api.get('/status', systemStatus.show)
  // Whether APP_SECRET is being rotated and what is left to seal again (decision 0007 point 12): admins.
  api.get('/health/secrets', health.secrets)
  // The Backups card on Settings: status, the runs, and the cron and retention an admin sets (decision 0007 point 9).
  api.get('/backups', backups.show)
    .patch('/backups', backups.update)
    .post('/backups/run', backups.run)
  // The backups an admin may download (decision 0007 point 10): admins; session only, never a token.
  personal.get('/backups/downloads', backups.downloads)
  // The owner's confirmation that a copy of APP_SECRET and the backup key is kept apart from the server (decision 0004
  // point 17): admins; session only, never a token; audited.
  personal.post('/backups/kept-copy', backups.confirmKeptCopy)
  // Settings, Updates (decision 0004 point 6): the update history, the update notice (batch UP3) and the preview from a
  // release file. Admins; session only.
  personal.get('/upgrades', upgrades.history)
    .get('/upgrades/notice', upgrades.notice)
    .post('/upgrades/preview', upgrades.preview)
  // Taking a copy of the instance's data, of each kind (decision 0007 point 10: a backup, the instance export of point 11
  // and the audit log export of decision 0018 point 12): admins, signed in again; session only, never a token.
  personal.get('/instance/data/:kind/factors', takeData.factors)
    .post('/instance/data/:kind/options', takeData.passkeyOptions)
    .post('/instance/data/:kind/confirm', takeData.confirm)
    .post('/instance/data/:kind', takeData.take)
    .post('/instance/data/:kind/result', takeData.result)
  // The About screen: SHADE's version, licence and NOTICE (decision 0005).
  api.get('/about', about.show)

  // The modules' editor and token routes (`auth: 'session' | 'token'`): each route decides its own authentication,
  // so only the same-origin check runs here.
  routes(app, { prefix: '/api/packages', middleware: [moduleBodyLimit(config), browser] })
    .on(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], '/:name/*', moduleDispatcher(['session', 'token'], '/api/packages'))
}
