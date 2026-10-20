import type { Hono } from 'hono'
import type { Config } from '../config'
import * as ai from '../http/controllers/ai'
import * as auth from '../http/controllers/auth'
import * as collections from '../http/controllers/collections'
import * as deploys from '../http/controllers/deploys'
import * as email from '../http/controllers/email'
import * as errors from '../http/controllers/errors'
import * as forms from '../http/controllers/forms'
import * as media from '../http/controllers/media'
import * as pages from '../http/controllers/pages'
import * as payments from '../http/controllers/payments'
import * as pluginCatalog from '../http/controllers/plugin-catalog'
import { pluginDispatcher } from '../http/controllers/plugins'
import * as privacy from '../http/controllers/privacy'
import * as redirects from '../http/controllers/redirects'
import * as pluginPackages from '../http/controllers/plugin-packages'
import * as uploadedPlugins from '../http/controllers/uploaded-plugins'
import * as retention from '../http/controllers/retention'
import * as frontends from '../http/controllers/frontends'
import * as releases from '../http/controllers/releases'
import * as reviews from '../http/controllers/reviews'
import * as roles from '../http/controllers/roles'
import * as schedules from '../http/controllers/schedules'
import * as settings from '../http/controllers/settings'
import * as users from '../http/controllers/users'
import * as visitors from '../http/controllers/visitors'
import type { AppEnv } from '../http/env'
import { withSession } from '../http/middleware/auth'
import { defaultBodyLimit } from '../http/middleware/body-limit'
import { sameOrigin } from '../http/middleware/origin'
import { routes } from '../http/router'

/**
 * The editors' API (admin role): the admin screens call these with the session cookie. Changes sent from another
 * site are refused first (CSRF, login CSRF), then `ctx` is set from the session; services decide what a missing
 * actor may do (sign-in accepts it, everything else answers 401). Every group starts with the body size limit.
 */
export function apiRoutes(app: Hono<AppEnv>, config: Config): void {
  const limit = defaultBodyLimit(config)
  const browser = sameOrigin({ origin: config.PUBLIC_URL })
  const api = routes(app, { prefix: '/api', middleware: [limit, browser, withSession()] })

  // Signing in and the editor's own account.
  api.post('/auth/login', auth.login)
    .post('/auth/two-factor', auth.twoFactor)
    .post('/auth/forgot-password', auth.forgotPassword)
    .post('/auth/reset-password', auth.resetPassword)
    .post('/auth/confirm-email', auth.confirmEmail)
    .post('/auth/logout', auth.logout)
    .get('/auth/me', auth.me)
    .on(['GET', 'POST'], '/auth/*', auth.betterAuth)
    .put('/account/locale', auth.setLocale)
    .patch('/account/profile', auth.updateProfile)
    .post('/account/email', auth.changeEmail)
    .post('/account/password', auth.updatePassword)
    .post('/account/two-factor/start', auth.startTwoFactorSetup)
    .post('/account/two-factor/confirm', auth.confirmTwoFactorSetup)
    .post('/account/two-factor/disable', auth.disableTwoFactorSetup)

  // Editors, API tokens and the audit log.
  api.get('/users', users.index)
    .post('/users', users.store)
    .patch('/users/:id', users.update)
    .delete('/users/:id', users.destroy)
    .post('/users/:id/invite', users.invite)
    .post('/users/:id/reset-two-factor', users.resetTwoFactorFor)
    .get('/tokens', users.tokens)
    .post('/tokens', users.storeToken)
    .delete('/tokens/:id', users.revokeToken)
    .get('/audit', users.audit)
    .get('/audit/actions', users.auditActions)

  // Custom roles (decision 0036).
  api.get('/roles', roles.index)
    .get('/roles/actions', roles.actions)
    .post('/roles', roles.store)
    .put('/roles/:key', roles.update)
    .delete('/roles/:key', roles.destroy)

  // Theme, settings, languages, previews of the theme and the layout, data sources, block types.
  api.get('/theme', settings.theme)
    .put('/theme', settings.updateThemeTokens)
    .get('/theme/css', settings.css)
    .put('/theme/css', settings.updateCss)
    .post('/theme/preview', settings.themePreview)
    .post('/layout/preview', settings.layoutPreview)
    .get('/settings', settings.show)
    .get('/settings/public', settings.publicSettings)
    .patch('/settings', settings.update)
    .get('/languages', settings.languages)
    .get('/data-sources', settings.dataSources)
    .get('/blocks', pages.blockTypes)

  // Scheduled publishing (decision 0035).
  api.get('/schedules', schedules.index)
    .get('/schedules/upcoming', schedules.upcoming)
    .post('/schedules', schedules.store)
    .post('/schedules/:id/cancel', schedules.cancel)

  // Review workflows (decision 0037).
  api.get('/reviews', reviews.queue)
    .get('/reviews/count', reviews.count)
    .get('/reviews/for', reviews.forItem)
    .post('/reviews', reviews.submit)
    .post('/reviews/:id/approve', reviews.approve)
    .post('/reviews/:id/send-back', reviews.sendBack)
    .post('/reviews/:id/withdraw', reviews.withdraw)

  // Frontends besides SHADE's own site (decision 0041).
  api.get('/frontends', frontends.index)
    .post('/frontends', frontends.store)
    .put('/frontends/:id', frontends.update)
    .delete('/frontends/:id', frontends.destroy)

  // Releases (decision 0038).
  api.get('/releases', releases.index)
    .get('/releases/for', releases.forItem)
    .post('/releases', releases.store)
    .get('/releases/:id', releases.show)
    .put('/releases/:id', releases.update)
    .delete('/releases/:id', releases.destroy)
    .post('/releases/:id/items', releases.addItem)
    .delete('/releases/:id/items/:itemId', releases.removeItem)
    .post('/releases/:id/publish', releases.publish)

  // Deploys and AI changes.
  api.get('/deploys', deploys.index)
    .post('/deploys', deploys.store)
    .get('/ai-changes', ai.changes)
    .post('/ai-changes/:versionId/revert', ai.revert)

  api.group({ prefix: '/pages' }, group => group
    .get('', pages.index)
    .post('', pages.store)
    .get('/:id', pages.show)
    .patch('/:id', pages.update)
    .delete('/:id', pages.destroy)
    .put('/:id/draft', pages.saveDraftVersion)
    .put('/:id/language', pages.saveLanguage)
    .post('/:id/publish', pages.publish)
    .post('/:id/unpublish', pages.unpublish)
    .post('/:id/preview', pages.preview)
    .get('/:id/versions', pages.versions)
    .get('/:id/versions/:versionId', pages.version)
    .post('/:id/versions/:versionId/restore', pages.restoreVersion))

  api.group({ prefix: '/media' }, group => group
    .get('', media.index)
    .get('/:id', media.show)
    .patch('/:id', media.update)
    .delete('/:id', media.destroy)
    .get('/:id/usage', media.usage)
    .post('/:id/crop', media.crop))

  // Plugin files (up to 1 MB) to check and install: the same checks, with their own size limit.
  routes(app, { prefix: '/api/plugins/uploads', middleware: [browser, withSession()] })
    .post('/check', uploadedPlugins.fileLimit, uploadedPlugins.check)
    .post('', uploadedPlugins.fileLimit, uploadedPlugins.install)

  // Plugin packages with full access (up to 10 MB; decision 0044): the same checks, with their own size limit.
  routes(app, { prefix: '/api/plugins/packages', middleware: [browser, withSession()] })
    .post('/check', pluginPackages.fileLimit, pluginPackages.check)
    .post('', pluginPackages.fileLimit, pluginPackages.install)

  // The uploads: the same checks, with their own larger size limits instead of the default one.
  routes(app, { prefix: '/api/media', middleware: [browser, withSession()] })
    .post('', media.uploadLimit, media.store)
    .post('/:id/replace', media.replaceLimit, media.replace)

  api.group({ prefix: '/collections/:slug' }, group => group
    .get('', collections.index)
    .post('', collections.store)
    .get('/singleton', collections.singleton)
    .get('/:id', collections.show)
    .put('/:id', collections.update)
    .delete('/:id', collections.destroy)
    .post('/:id/publish', collections.publish)
    .post('/:id/unpublish', collections.unpublish)
    .get('/:id/versions', collections.versions)
    .get('/:id/versions/:versionId', collections.version)
    .post('/:id/versions/:versionId/restore', collections.restoreVersion))

  // Managing plugins (cleanup step 7b): three areas under `/api/plugins`, whose names no plugin may take
  // (`RESERVED_NAMES`), so they never meet a plugin's own routes (`/api/plugins/<name>/*`, below).
  // Uploaded plugins (decision 0034).
  api.group({ prefix: '/plugins/uploads' }, group => group
    .get('/settings', uploadedPlugins.settings)
    .put('/settings', uploadedPlugins.updateSettings)
    .get('/pages', uploadedPlugins.pages)
    .post('/:name/remove', uploadedPlugins.remove)
    .get('/:name/export', uploadedPlugins.exportData)
    .get('/:name/pages/:slug', uploadedPlugins.page)
    .put('/:name/pages/:slug', uploadedPlugins.savePage))

  // Installed packages (decision 0044), the restart they need and their compiled admin files (roadmap 15.3).
  api.group({ prefix: '/plugins/packages' }, group => group
    .get('', pluginPackages.index)
    .get('/admin', pluginPackages.admin)
    .post('/restart', pluginPackages.restart)
    .delete('/:name', pluginPackages.destroy)
    .get('/:name/:version/*', pluginPackages.file))

  // The Plugins page: every plugin, its switch and settings, turning off and backups (decision 0011).
  api.group({ prefix: '/plugins/catalog' }, group => group
    .get('', pluginCatalog.index)
    .get('/enabled', pluginCatalog.enabled)
    .get('/switches', pluginCatalog.switches)
    .get('/backups', pluginCatalog.backups)
    .get('/backups/:id', pluginCatalog.backup)
    .delete('/backups/:id', pluginCatalog.destroyBackup)
    .put('/:name/enabled', pluginCatalog.setEnabled)
    .put('/:name/settings', pluginCatalog.updateSettings)
    .get('/:name/impact', pluginCatalog.impact)
    .post('/:name/turn-off', pluginCatalog.turnOff)
    .get('/:name/export', pluginCatalog.exportData)
    .post('/:name/uninstall', pluginCatalog.uninstall))

  api.get('/redirects', redirects.index)
    .post('/redirects', redirects.store)
    .delete('/redirects/:id', redirects.destroy)

  api.get('/email/settings', email.settings)
    .put('/email/settings', email.updateSettings)
    .post('/email/test', email.test)
    .get('/email/log', email.log)

  api.get('/payments/settings', payments.settings)
    .put('/payments/settings', payments.updateSettings)
    .get('/payments', payments.index)

  api.group({ prefix: '/visitors' }, group => group
    .get('/settings', visitors.settings)
    .put('/settings', visitors.updateSettings)
    .get('', visitors.index)
    .get('/groups', visitors.groupOptions)
    .patch('/:id', visitors.update)
    .get('/:id/groups', visitors.groups)
    .post('/:id/groups', visitors.giveGroup)
    .delete('/:id/groups/:membership', visitors.takeGroup)
    .post('/:id/resend-confirmation', visitors.resendConfirmation)
    .post('/:id/password-link', visitors.sendPasswordLink)
    .post('/:id/sign-out', visitors.signOut)
    .delete('/:id', visitors.destroy))

  api.group({ prefix: '/forms' }, group => group
    .get('/submissions/unread-count', forms.unreadCount)
    .get('/submission-forms', forms.forms)
    .delete('/:id/submissions', forms.destroyAll)
    .put('/:id/submissions/:submission/read', forms.mark)
    .get('/:id/submissions', forms.submissions)
    .get('/:id/submissions.csv', forms.exportCsv)
    .delete('/:id/submissions/:submission', forms.destroy)
    // The plugins a form's submissions go to (decision 0055).
    .post('/:id/submissions/:submission/resend', forms.resend)
    .get('/:id/plugins', forms.plugins)
    .post('/:id/plugins', forms.connect)
    .delete('/:id/plugins/:plugin', forms.disconnect))

  api.get('/retention', retention.show)
    .put('/retention', retention.update)
    .get('/retention/preview', retention.preview)
    .post('/retention/run', retention.run)

  api.post('/privacy/find', privacy.find)
    .post('/privacy/erase', privacy.erase)

  // The error log and security alerts (decision 0054). Plugins' admin parts that failed in an editor's browser
  // (decision 0056): any signed-in editor, 16 KB, 30 per account in ten minutes.
  api.post('/errors/plugin-parts', errors.reportLimit, errors.partLimit, errors.reportPart)
  api.get('/errors', errors.index)
    .put('/errors/:id/resolved', errors.resolve)
    .get('/errors/alerts', errors.alerts)
    .get('/errors/alert-rules', errors.alertRules)
    .put('/errors/alert-rules', errors.updateRules)

  // The plugins' editor and token routes (`auth: 'session' | 'token'`): each route decides its own authentication,
  // so only the same-origin check runs here.
  routes(app, { prefix: '/api/plugins', middleware: [limit, browser] })
    .on(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], '/:name/*', pluginDispatcher(['session', 'token'], '/api/plugins'))
}
