import type { Hono } from 'hono'
import type { Config } from '../config.ts'
import * as about from '../http/controllers/about.ts'
import * as ai from '../http/controllers/ai.ts'
import * as auth from '../http/controllers/auth.ts'
import * as collections from '../http/controllers/collections.ts'
import * as entryImports from '../http/controllers/entry-imports.ts'
import * as dataMigrations from '../http/controllers/data-migrations.ts'
import * as email from '../http/controllers/email.ts'
import * as errors from '../http/controllers/errors.ts'
import * as forms from '../http/controllers/forms.ts'
import * as health from '../http/controllers/health.ts'
import * as webhooks from '../http/controllers/webhooks.ts'
import * as media from '../http/controllers/media.ts'
import * as payments from '../http/controllers/payments.ts'
import * as pluginCatalog from '../http/controllers/plugin-catalog.ts'
import { pluginDispatcher } from '../http/controllers/plugins.ts'
import * as presence from '../http/controllers/presence.ts'
import * as consent from '../http/controllers/consent.ts'
import * as privacy from '../http/controllers/privacy.ts'
import * as contacts from '../http/controllers/contacts.ts'
import * as locations from '../http/controllers/locations.ts'
import * as tax from '../http/controllers/tax.ts'
import * as pluginPackages from '../http/controllers/plugin-packages.ts'
import * as pluginApprovals from '../http/controllers/plugin-approvals.ts'
import * as outboundCalls from '../http/controllers/outbound-calls.ts'
import * as pluginOAuth from '../http/controllers/plugin-oauth.ts'
import * as untrustedPlugins from '../http/controllers/untrusted-plugins.ts'
import * as pluginCapabilities from '../http/controllers/plugin-capabilities.ts'
import * as pluginTrust from '../http/controllers/plugin-trust.ts'
import * as pluginHealth from '../http/controllers/plugin-health.ts'
import * as featureHealth from '../http/controllers/feature-health.ts'
import * as outsideServices from '../http/controllers/outside-services.ts'
import * as pluginProcesses from '../http/controllers/plugin-processes.ts'
import * as backups from '../http/controllers/backups.ts'
import * as takeData from '../http/controllers/take-data.ts'
import * as instanceExport from '../http/controllers/instance-export.ts'
import * as retention from '../http/controllers/retention.ts'
import * as dashboard from '../http/controllers/dashboard.ts'
import * as frontends from '../http/controllers/frontends.ts'
import * as previews from '../http/controllers/previews.ts'
import * as purgeTargets from '../http/controllers/purge-targets.ts'
import * as releases from '../http/controllers/releases.ts'
import * as reviews from '../http/controllers/reviews.ts'
import * as groups from '../http/controllers/groups.ts'
import * as roles from '../http/controllers/roles.ts'
import * as schedules from '../http/controllers/schedules.ts'
import * as search from '../http/controllers/search.ts'
import * as programs from '../http/controllers/programs.ts'
import * as settings from '../http/controllers/settings.ts'
import * as team from '../http/controllers/team.ts'
import * as trash from '../http/controllers/trash.ts'
import * as users from '../http/controllers/users.ts'
import { reloadsSandbox } from '../http/middleware/sandbox.ts'
import type { AppEnv } from '../http/env.ts'
import { withSession, withToken } from '../http/middleware/auth.ts'
import { defaultBodyLimit } from '../http/middleware/body-limit.ts'
import { featureOn } from '../http/middleware/features.ts'
import { sameOrigin } from '../http/middleware/origin.ts'
import { LIMITS } from '../http/limits.ts'
import { rateLimit } from '../http/middleware/protection.ts'
import { routes } from '../http/router.ts'

/**
 * The editors' API (admin role): the admin screens call these with the session cookie. Changes sent from another
 * site are refused first (CSRF, login CSRF), then `ctx` is set from the session; services decide what a missing
 * actor may do (sign-in accepts it, everything else answers 401). Every group starts with the body size limit.
 *
 * Two kinds of group (decision 0006 point 12): `api` also takes an automation token (`Authorization: Bearer`), which
 * acts as its owner within its actions; `personal` takes the session only and refuses any `Authorization` header:
 * signing in and a person's own account, the team, roles and tokens, users' accounts, the client's programs,
 * plugin packages and approvals (code that runs trusted), bulk exports (a plugin's data, a form's submissions as CSV:
 * no bulk export for a token), removing a plugin, and the email settings (where password links go). A new route joins the group it belongs to. A group of an optional
 * core feature (payments, forms, webhooks) starts with `featureOn`: its routes answer 404 while the feature is off (decision 0004 point 20).
 */
export function apiRoutes(app: Hono<AppEnv>, config: Config): void {
  const limit = defaultBodyLimit(config)
  const browser = sameOrigin({ origin: config.adminUrl })
  const api = routes(app, { prefix: '/api', middleware: [limit, browser, withSession({ tokens: true })] })
  const personal = routes(app, { prefix: '/api', middleware: [limit, browser, withSession()] })

  // Signing in and the editor's own account.
  personal.post('/auth/login', auth.login)
    .post('/auth/two-factor', auth.twoFactor)
    .post('/auth/forgot-password', auth.forgotPassword)
    .post('/auth/reset-password', auth.resetPassword)
    .post('/auth/confirm-email', auth.confirmEmail)
    .post('/auth/logout', auth.logout)
    .get('/auth/me', auth.me)
    .on(['GET', 'POST'], '/auth/*', auth.betterAuth)
    .put('/account/locale', auth.setLocale)
    .put('/account/profile', auth.updateProfile)
    .post('/account/email', auth.changeEmail)
    .post('/account/password', auth.updatePassword)
    .post('/account/two-factor/start', auth.startTwoFactorSetup)
    .post('/account/two-factor/confirm', auth.confirmTwoFactorSetup)
    .post('/account/two-factor/disable', auth.disableTwoFactorSetup)
    .post('/account/passkeys/allow', auth.allowPasskey)

  // The team and API tokens.
  personal.get('/team', team.index)
    .get('/team/roles', team.givableRoles)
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
  // Exporting it (decision 0019 point 12): admins, signed in again; session only, never a token.
  personal.get('/audit/export/factors', team.auditExportFactorsOf)
    .post('/audit/export/options', team.auditExportPasskey)
    .post('/audit/export/confirm', team.confirmExport)
    .post('/audit/export', team.exportAudit)
    .post('/audit/export/result', team.exportResult)

  // Team groups (decision 0006 point 17), and the groups of an entry: admins only.
  personal.get('/team/groups', groups.index)
    .post('/team/groups', groups.store)
    .patch('/team/groups/:id', groups.update)
    .delete('/team/groups/:id', groups.destroy)
    .get('/collections/:slug/:id/groups', collections.groups)
    .put('/collections/:slug/:id/groups', collections.setGroups)

  // Core previews (C14): a team member signed in makes a preview or share link of an entry or a release, or revokes a
  // share; never with a token.
  personal.post('/collections/:slug/:id/preview', previews.entry)
    .post('/releases/:id/preview', previews.release)
    .delete('/previews/shares/:id', previews.revoke)

  // Roles (decision 0006, decision 0050): custom and plugin roles, the built-in ones read only, and "why can't they".
  personal.get('/roles', roles.index)
    .get('/roles/actions', roles.actions)
    .get('/roles/built-in', roles.builtIn)
    .get('/roles/why', roles.why)
    .post('/roles', roles.store)
    .put('/roles/:key', roles.update)
    .delete('/roles/:key', roles.destroy)

  // Settings, languages, data sources. (A website's theme, layout previews, builds, pages and redirects
  // are the website plugin's routes since decision 0013.)
  api.get('/settings', settings.show)
    .get('/settings/public', settings.publicSettings)
    .patch('/settings', settings.update)
    .get('/settings/usage', settings.usage)
    .get('/settings/features', settings.features)
    .put('/settings/features/:name', settings.switchFeature)
    .post('/settings/features/:name/resume', settings.resumeFeature)
    .get('/languages', settings.languages)
  // The places of the business (decision 0055 point 7.3): read with settings.read, changed with settings.update.
  api.group({ prefix: '/locations' }, group => group
    .get('', locations.index)
    .post('', locations.store)
    .put('/:id', locations.update)
    .delete('/:id', locations.destroy))
  // VAT (decision 0055 point 7.6): the business's rates and the VIES switch (settings.update), the One-Stop-Shop report (settings.read).
  api.group({ prefix: '/tax' }, group => group
    .get('/rates', tax.rates)
    .put('/rates', tax.setRate)
    .put('/vies', tax.setVies)
    .get('/oss', tax.oss))
  // Maintenance mode (decision 0002 point 16): the banner and Settings read it; only an admin switches it, never with a token.
  personal.get('/maintenance', settings.maintenance)
    .put('/maintenance', settings.switchMaintenance)

  // Building the search index again (decision 0005 point 12.4): its button and progress in Settings, admins only.
  api.group({ prefix: '/search', middleware: [featureOn('search')] }, group => group
    .get('/rebuild', search.rebuildStatus)
    .post('/rebuild', search.rebuild))

  // Scheduled publishing (decision 0012).
  api.get('/schedules', schedules.index)
    .post('/schedules', schedules.store)
    .post('/schedules/:id/cancel', schedules.cancel)

  // Review workflows (decision 0012).
  api.get('/reviews', reviews.queue)
    .get('/reviews/count', reviews.count)
    .get('/reviews/for', reviews.forItem)
    .post('/reviews', reviews.submit)
    .post('/reviews/:id/approve', reviews.approve)
    .post('/reviews/:id/send-back', reviews.sendBack)
    .post('/reviews/:id/withdraw', reviews.withdraw)

  // Frontends besides SHADE's own site (decision 0017).
  api.get('/frontends', frontends.index)
    .post('/frontends', frontends.store)
    .put('/frontends/:id', frontends.update)
    .delete('/frontends/:id', frontends.destroy)
  // Purging the caches in front of what SHADE serves (decision 0017 point 11): admins add, test and remove targets;
  // Clear cache now for those who may rebuild.
  api.get('/purge-targets', purgeTargets.index)
    .post('/purge-targets', purgeTargets.store)
    .post('/purge-targets/clear', purgeTargets.clear)
    .post('/purge-targets/:id/test', purgeTargets.test)
    .delete('/purge-targets/:id', purgeTargets.destroy)
  // A frontend's builder reports a build with a build token (decision 0017 point 11.2), as the website's builder does.
  routes(app, { prefix: '/api/frontends', middleware: [limit, browser, withToken('content'), rateLimit(LIMITS.buildReport)] })
    .post('/:id/builds/report', purgeTargets.report)

  // Releases (decision 0012).
  api.get('/releases', releases.index)
    .get('/releases/for', releases.forItem)
    .post('/releases', releases.store)
    .get('/releases/:id', releases.show)
    .put('/releases/:id', releases.update)
    .delete('/releases/:id', releases.destroy)
    .post('/releases/:id/items', releases.addItem)
    .delete('/releases/:id/items/:itemId', releases.removeItem)
    .post('/releases/:id/publish', releases.publish)
  // Core previews (C14): the frontends that preview, and the share links of an entry or a release.
  api.get('/previews/frontends', previews.frontends)
    .get('/collections/:slug/:id/preview-shares', previews.entryShares)
    .get('/releases/:id/preview-shares', previews.releaseShares)

  // AI changes.
  api.get('/ai-changes', ai.changes)
    .post('/ai-changes/:versionId/revert', ai.revert)

  api.group({ prefix: '/media' }, group => group
    .get('', media.index)
    .get('/:id', media.show)
    .patch('/:id', media.update)
    .delete('/:id', media.destroy)
    .get('/:id/usage', media.usage)
    .post('/:id/crop', media.crop))

  // Sandbox packages (up to 1 MB) to check and install: the same checks, with their own size limit.
  routes(app, { prefix: '/api/plugins/untrusted', middleware: [browser, withSession()] })
    .post('/check', untrustedPlugins.fileLimit, untrustedPlugins.check)
    .post('', untrustedPlugins.fileLimit, reloadsSandbox(() => 'installing an untrusted plugin'), untrustedPlugins.install)

  // Server packages (up to 10 MB; decision 0007): the same checks, with their own size limit.
  routes(app, { prefix: '/api/plugins/packages', middleware: [browser, withSession()] })
    .post('/check', pluginPackages.fileLimit, pluginPackages.check)
    .post('', pluginPackages.fileLimit, pluginPackages.install)

  // Server packages for an admin to approve (decision 0007 point 6), only while the operator switched approvals on
  // (SHADE_PLUGIN_APPROVAL): otherwise none of /api/plugins/approvals exists. Uploads have the server packages' limit.
  if (config.pluginApprovals) {
    routes(app, { prefix: '/api/plugins/approvals', middleware: [browser, withSession()] })
      .post('', pluginPackages.fileLimit, pluginApprovals.store)
  }

  // The uploads: the same checks, with their own larger size limits instead of the default one.
  routes(app, { prefix: '/api/media', middleware: [browser, withSession({ tokens: true })] })
    .post('', media.uploadLimit, media.store)
    .post('/:id/replace', media.replaceLimit, media.replace)

  // Importing entries into one collection (decision 0005 point 15): a session only (a bulk change, as the member who
  // starts it), with the file's own size limit instead of the default one.
  routes(app, { prefix: '/api/collections/:slug/imports', middleware: [browser, withSession()] })
    .post('/check', entryImports.fileLimit, entryImports.check)
    .post('', entryImports.fileLimit, entryImports.start)
    .get('/:id', limit, entryImports.show)
    .get('/:id/problems.csv', limit, entryImports.problems)

  api.group({ prefix: '/collections/:slug' }, group => group
    .get('', collections.index)
    .post('', collections.store)
    .get('/singleton', collections.singleton)
    .get('/:id', collections.show)
    .put('/:id', collections.update)
    .delete('/:id', collections.destroy)
    .post('/:id/publish', collections.publish)
    .post('/:id/unpublish', collections.unpublish)
    .post('/:id/translations/done', collections.translationDone)
    .get('/:id/versions', collections.versions)
    .get('/:id/versions/:versionId', collections.version)
    .get('/:id/versions/:versionId/changes', collections.versionChanges)
    .post('/:id/versions/:versionId/restore', collections.restoreVersion))

  // Who else has an entry open (decision 0010 point 24): team members' sessions only, never a token, read without
  // extending them (an open editor sends these by itself); part of the realtime feature, so not found while it is off.
  routes(app, { prefix: '/api/collections/:slug/:id/presence', middleware: [featureOn('realtime'), limit, browser, withSession({ background: true })] })
    .get('', presence.show)
    .post('', presence.heartbeatLimit, presence.heartbeat)
    .delete('', presence.leave)

  // The trash (decision 0005 point 14): deleting an entry or a media item above moves it here.
  api.group({ prefix: '/trash' }, group => group
    .get('', trash.index)
    .delete('', trash.empty)
    .post('/entries/:slug/:id/restore', trash.restoreEntryAction)
    .delete('/entries/:slug/:id', trash.purgeEntryAction)
    .post('/media/:id/restore', trash.restoreMediaAction)
    .delete('/media/:id', trash.purgeMediaAction))

  // Managing plugins (cleanup step 7b): the areas under `/api/plugins`, whose names no plugin may take
  // (`RESERVED_NAMES`), so they never meet a plugin's own routes (`/api/plugins/<name>/*`, below).
  // Untrusted plugins (decision 0007), under the area's name `untrusted`.
  api.group({ prefix: '/plugins/untrusted' }, group => group
    .get('/settings', untrustedPlugins.settings)
    .put('/settings', untrustedPlugins.updateSettings)
    .get('/pages', untrustedPlugins.pages)
    .get('/:name/pages/:slug', untrustedPlugins.page)
    .put('/:name/pages/:slug', untrustedPlugins.savePage))
  // Removing one and exporting its data: session only, never a token (decision 0006 point 12).
  personal.group({ prefix: '/plugins/untrusted' }, group => group
    .post('/:name/remove', reloadsSandbox(c => `removing ${c.req.param('name')}`), untrustedPlugins.remove)
    .get('/:name/export', untrustedPlugins.exportData))

  // Plugins' OAuth2 connections (decision 0049 point 9.9, batch C2): session only, never a token, since a connection
  // is bound to the session that started it. The callback is the instance's one redirect address.
  personal.group({ prefix: '/plugins/oauth' }, group => group
    .get('/callback', pluginOAuth.callback)
    .get('/:plugin', pluginOAuth.index)
    .post('/:plugin/:provider/start', pluginOAuth.start)
    .delete('/:plugin/:provider/:account', pluginOAuth.disconnect))

  // Server packages (decision 0007), the restart they need and their compiled admin files (roadmap 15.3).
  personal.group({ prefix: '/plugins/packages' }, group => group
    .get('', pluginPackages.index)
    .get('/admin', pluginPackages.admin)
    .post('/restart', pluginPackages.restart)
    .delete('/:name', pluginPackages.destroy)
    .get('/:name/:version/*', pluginPackages.file))

  // Each plugin's capabilities (decision 0008): their states, and an admin's switch of an optional one.
  api.group({ prefix: '/plugins/capabilities' }, group => group
    .get('/:name', pluginCapabilities.show)
    .put('/:name/:capability', pluginCapabilities.update))

  // The approval flow (decision 0007 point 6): pending packages and their checks, signing in again, approving,
  // discarding and revoking. Only while the operator switched approvals on.
  if (config.pluginApprovals) {
    personal.group({ prefix: '/plugins/approvals' }, group => group
      .get('', pluginApprovals.index)
      .post('/reauthenticate/options', pluginApprovals.passkeyOptions)
      .post('/reauthenticate', pluginApprovals.reauthenticate)
      .get('/:name', pluginApprovals.show)
      .post('/:name/approve', pluginApprovals.approve)
      .post('/:name/discard', pluginApprovals.discard)
      .delete('/:id', pluginApprovals.revoke))
  }

  // The instance's trust (decision 0007): its trusted keys, approvals, untrusted plugins allowed, and counts.
  api.get('/plugins/trust', pluginTrust.show)

  // Plugins' processes (decision 0010 point 16): their state on every worker, and an admin's Restart.
  api.group({ prefix: '/plugins/processes' }, group => group
    .get('', pluginProcesses.index)
    .post('/:name/:process/restart', pluginProcesses.restart))

  // Plugins' health (decision 0010 point 23): what SHADE measured beside each plugin's own check.
  api.get('/plugins/health', pluginHealth.index)

  // Plugins' calls out and the limits on them (decision 0008 point 3): the use beside the breakers, and an admin's tighter limit.
  api.group({ prefix: '/plugins/outbound' }, group => group
    .get('', outboundCalls.index)
    .put('', outboundCalls.update))

  // The core features' health and pausing (decision 0004 point 20.6).
  api.get('/features/health', featureHealth.index)
  // The background data migrations (decision 0002 point 6.1): their progress on Settings, with Pause, Resume and Retry.
  api.get('/data-migrations', dataMigrations.index)
    .post('/data-migrations/:id/pause', dataMigrations.pause)
    .post('/data-migrations/:id/resume', dataMigrations.resume)
    .post('/data-migrations/:id/retry', dataMigrations.retry)

  // The outside services SHADE stopped calling for a while, and "Try now" (decision 0019 point 13.10).
  api.get('/outside-services', outsideServices.index)
    .post('/outside-services/retry', outsideServices.retry)

  // The client's programs (decision 0002 point 14): declarations, approving one after signing in again, and revoking; with a
  // host, starting and stopping them there, and their logs and metrics.
  personal.group({ prefix: '/programs' }, group => group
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

  // The Plugins page: every plugin, its switch and settings, turning off and backups (decision 0007).
  api.group({ prefix: '/plugins/catalog' }, group => group
    .get('', pluginCatalog.index)
    .get('/switches', pluginCatalog.switches)
    .get('/backups', pluginCatalog.backups)
    .get('/backups/:id', pluginCatalog.backup)
    .delete('/backups/:id', pluginCatalog.destroyBackup)
    .put('/:name/enabled', reloadsSandbox(c => `switching ${c.req.param('name')}`), pluginCatalog.setEnabled)
    .put('/:name/settings', pluginCatalog.updateSettings)
    .get('/:name/impact', pluginCatalog.impact)
    .post('/:name/turn-off', reloadsSandbox(c => `turning ${c.req.param('name')} off`), pluginCatalog.turnOff))
  // Exporting a plugin's data and uninstalling it: session only, never a token (decision 0006 point 12).
  personal.group({ prefix: '/plugins/catalog' }, group => group
    .get('/:name/export', pluginCatalog.exportData)
    .post('/:name/uninstall', pluginCatalog.uninstall))

  // Changing the email settings decides where password links go: session only, never a token (decision 0006 point 12).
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
  // The wording of core's emails, a reset or sign-in link's among them: session only, never a token (decision 0006 point 12).
  personal.put('/email/templates/:id/:language', email.updateTemplate)
    .delete('/email/templates/:id/:language', email.resetTemplate)

  // Payments (an optional feature, decision 0004 point 20.5): not found while an admin has it switched off.
  api.group({ prefix: '/payments', middleware: [featureOn('payments')] }, group => group
    .get('/settings', payments.settings)
    .put('/settings', payments.updateSettings)
    .get('', payments.index))

  personal.group({ prefix: '/users' }, group => group
    .get('/settings', users.settings)
    .put('/settings', users.updateSettings)
    .get('', users.index)
    .get('/roles', users.roleOptions)
    .patch('/:id', users.update)
    .get('/:id/roles', users.roles)
    .post('/:id/roles', users.giveRole)
    .delete('/:id/roles/:membership', users.takeRole)
    .post('/:id/resend-confirmation', users.resendConfirmation)
    .post('/:id/password-link', users.sendPasswordLink)
    .post('/:id/sign-out', users.signOut)
    .delete('/:id', users.destroy))

  // Contacts, the People screen (decision 0053 point 6): session only, as the users are.
  personal.group({ prefix: '/contacts' }, group => group
    .get('', contacts.index)
    .get('/:id', contacts.show))

  // Forms' submissions (an optional feature, decision 0004 point 20.5): not found while an admin has it switched off.
  api.group({ prefix: '/forms', middleware: [featureOn('forms')] }, group => group
    .get('/submissions/unread-count', forms.unreadCount)
    .get('/submission-forms', forms.forms)
    .delete('/:id/submissions', forms.destroyAll)
    .put('/:id/submissions/:submission/read', forms.mark)
    .get('/:id/submissions', forms.submissions)
    .delete('/:id/submissions/:submission', forms.destroy)
    // The plugins a form's submissions go to (decision 0010).
    .post('/:id/submissions/:submission/resend', forms.resend)
    .get('/:id/plugins', forms.plugins)
    .post('/:id/plugins', forms.connect)
    .delete('/:id/plugins/:plugin', forms.disconnect))
  // A form's submissions as CSV: a bulk export, session only (decision 0006 point 12).
  personal.group({ prefix: '/forms', middleware: [featureOn('forms')] }, group => group
    .get('/:id/submissions.csv', forms.exportCsv))

  // Outgoing webhooks (decision 0010 point 20): the addresses events go to, and each one's delivery log.
  api.group({ prefix: '/webhooks', middleware: [featureOn('webhooks')] }, group => group
    .get('/events', webhooks.events)
    .get('', webhooks.index)
    .post('', webhooks.store)
    .put('/:id', webhooks.update)
    .delete('/:id', webhooks.destroy)
    .get('/:id/deliveries', webhooks.deliveries)
    .post('/:id/deliveries/:delivery/resend', webhooks.resend))

  // Dashboard layouts (decision 0009 point 22): the signed-in team member's own, and the instance default.
  api.get('/dashboard/edited-lately', dashboard.editedLately)
    .get('/dashboard/layout', dashboard.show)
    .put('/dashboard/layout', dashboard.update)
    .delete('/dashboard/layout', dashboard.reset)

  api.get('/retention', retention.show)
    .patch('/retention', retention.update)
    .get('/retention/preview', retention.preview)
    .post('/retention/run', retention.run)

  // Session only (review F2): finding what is kept about a person is an export of their data, and erasing takes their
  // user account with it; neither is for a token, as no bulk export is (decision 0006 point 12).
  personal.post('/privacy/find', privacy.find)
    .post('/privacy/erase', privacy.erase)
    // Proof of consent (decision 0018 point 6): a visitor's receipts by the id their banner showed them, session only too.
    .post('/consent/receipts/find', consent.findReceipts)
    .post('/consent/receipts/erase', consent.eraseReceipts)
  // The banner configurations the site has had (admins).
  api.get('/consent/configurations', consent.configurations)

  // The error log and security alerts (decision 0019). Plugins' admin parts that failed in an editor's browser
  // (decision 0019): any signed-in editor, 16 KB, 30 per account in ten minutes.
  api.post('/errors/plugin-parts', errors.reportLimit, errors.partLimit, errors.reportPart)
  api.get('/errors', errors.index)
    .put('/errors/:id/resolved', errors.resolve)
    .get('/errors/alerts', errors.alerts)
    .get('/errors/alert-rules', errors.alertRules)
    .patch('/errors/alert-rules', errors.updateRules)
    // The event bus's deliveries that gave up, and sending one again (decision 0051 point 4).
    .get('/errors/deliveries', errors.deliveries)
    .post('/errors/deliveries/:id/resend', errors.resendDelivery)
  // Whether a worker container answers (decision 0002 point 3): every admin screen asks.
  api.get('/health/worker', health.backgroundWork)
  // When the last good backup and restore rehearsal were (decision 0003 point 9.8): admins.
  api.get('/health/backups', health.backups)
  // Whether APP_SECRET is being rotated and what is left to seal again (decision 0003 point 12): admins.
  api.get('/health/secrets', health.secrets)
  // The Backups card on Settings: status, the runs, and the cron and retention an admin sets (decision 0003 point 9).
  api.get('/backups', backups.show)
    .patch('/backups', backups.update)
    .post('/backups/run', backups.run)
  // The backups an admin may download (decision 0003 point 10): admins; session only, never a token.
  personal.get('/backups/downloads', backups.downloads)
  // Taking a copy of the instance's data, of each kind (decision 0003 point 10: a backup): admins, signed in again;
  // session only, never a token.
  personal.get('/instance/data/:kind/factors', takeData.factors)
    .post('/instance/data/:kind/options', takeData.passkeyOptions)
    .post('/instance/data/:kind/confirm', takeData.confirm)
    .post('/instance/data/:kind', takeData.take)
  // Exporting the instance (decision 0003 point 11): admins, signed in again; session only, never a token.
  personal.get('/instance/export/factors', instanceExport.factors)
    .post('/instance/export/options', instanceExport.passkeyOptions)
    .post('/instance/export/confirm', instanceExport.confirm)
    .post('/instance/export', instanceExport.download)
  // The About screen: SHADE's version, licence and NOTICE (decision 0020).
  api.get('/about', about.show)

  // The plugins' editor and token routes (`auth: 'session' | 'token'`): each route decides its own authentication,
  // so only the same-origin check runs here.
  routes(app, { prefix: '/api/plugins', middleware: [limit, browser] })
    .on(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], '/:name/*', pluginDispatcher(['session', 'token'], '/api/plugins'))
}
