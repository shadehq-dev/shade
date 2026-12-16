import { installedModules } from '../../../../kernel/modules/loader.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import { ContentSources, mergeContentSources, type ContentSources as ContentSourcesType } from '../shared/content-sources.ts'

/*
 * The data sources registry (RS9d): `shared/content-sources.ts` moved here from `kernel/content-sources.ts` — the
 * kernel imports no module, so the manifest part `allowedSources` and the aggregation of the installed modules'
 * sources are the content module's. The kernel's loader runs the registered part and never names it.
 */

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * Outside hosts the module's site parts (`site`) or admin screens (`admin`) load from, by kind: an embedded map's
     * `frame`, a video's `media`, an API's `connect`. Added to that side's Content-Security-Policy, the site's only
     * while the module is on. Each source is `https://` plus a host name (`https://*.example.com` for its subdomains, but
     * never for `script`, where a wildcard could span a shared host).
     */
    allowedSources?: { site?: ContentSourcesType, admin?: ContentSourcesType }
  }
}

registerManifestPart({
  key: 'allowedSources',
  validate: (plugin, problems) => {
    for (const side of ['site', 'admin'] as const) {
      const sources = plugin.allowedSources?.[side]
      if (sources && !ContentSources.safeParse(sources).success) problems.push(`allowedSources for the ${side} must be https:// host names, by kind (img, media, frame, connect, script, style, font), and a script source one host, without *.`)
    }
  }
})

/**
 * The outside hosts modules add to a Content-Security-Policy: for the site, those of the modules that are on; for the
 * admin, those of every installed module (the admin is one app, loaded before a module is switched on).
 */
export function moduleContentSources(side: 'site' | 'admin'): ContentSourcesType {
  return mergeContentSources(installedModules().filter(plugin => side === 'admin' || isInstalledModuleOn(plugin.name)).map(plugin => plugin.allowedSources?.[side]))
}
