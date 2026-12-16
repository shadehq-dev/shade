import type { ServiceContext } from '../../../kernel/context.ts'
import { readSiteSettings } from '../../../modules/settings/settings/server/index.ts'
import { languagesOf, pathOf } from './addresses.ts'

/*
 * Absolute addresses a module puts in what leaves the instance (emails, payment redirects, scripts): one place that
 * knows where the account API and the site are, so no module builds them by hand.
 */

/**
 * An address on the account API for a module's route (`/api/v1/account/<module>/<path>`), on the address visitors reach it at
 * (`ctx.accountUrl`, else `ctx.apiUrl`), with `query` as the query string. Null when neither address is set.
 */
export function accountApiUrl(ctx: ServiceContext, plugin: string, path: string, query?: Record<string, string>): string | null {
  const base = ctx.accountUrl ?? ctx.apiUrl
  if (!base) return null
  const search = query && Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''
  return `${base.replace(/\/+$/, '')}/api/v1/account/${plugin}/${path.replace(/^\/+/, '')}${search}`
}

/**
 * An address on the site, for `path` (`checkout/thanks`; a leading slash is fine), in `locale`'s language: no prefix
 * for the default language or one that is not visible, `/en/…` for another visible one. `locale` may be a region
 * (`en-GB` is `en`). The Site URL setting, without trailing slash, comes first.
 */
export async function siteUrl(ctx: ServiceContext, path: string, locale?: string): Promise<string> {
  const settings = await readSiteSettings(ctx)
  const languages = languagesOf(settings)
  const code = locale?.split('-')[0]
  const visible = code !== undefined && code !== languages.default && languages.visible.includes(code)
  const address = pathOf(languages, visible ? code : languages.default, path.replace(/^\/+/, ''))
  return `${settings.siteUrl.replace(/\/+$/, '')}${address === '/' ? '' : address}`
}
