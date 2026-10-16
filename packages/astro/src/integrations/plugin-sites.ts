import type { AstroIntegration } from 'astro'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PluginPackageSite } from '@shadecms/shade/schema'

export interface PluginSitesOptions {
  /** The CMS's address, e.g. `https://cms.example.com`. */
  apiUrl: string
  /** A read- or build-scope API token (`SHADE_API_TOKEN`). */
  token?: string
  /** Plugin folders in development mode (decision 0044, `SHADE_DEV_PLUGINS`): their site parts, used by `astro dev` only. */
  devPlugins?: readonly string[]
  /** For tests. */
  fetch?: typeof fetch
}

/** The module the site imports the plugins' site parts from: `import { pluginSites } from 'virtual:shade/plugin-sites'`. */
export const PLUGIN_SITES_MODULE = 'virtual:shade/plugin-sites'

/** A path inside a package: relative, forward slashes, no `.` or `..` (as the API checked when it was installed). */
const SAFE_PATH = /^[A-Za-z0-9_@-][A-Za-z0-9._@-]*(\/[A-Za-z0-9_@-][A-Za-z0-9._@-]*)*$/

/**
 * The site parts of the plugin packages installed on the CMS: their `site/` and `shared/` sources. An API from before
 * these existed (404) has none.
 */
export async function fetchPluginSites(apiUrl: string, token: string | undefined, fetchFn: typeof fetch = fetch): Promise<PluginPackageSite[]> {
  const response = await fetchFn(`${apiUrl.replace(/\/+$/, '')}/api/v1/content/plugin-sites`, { headers: token ? { authorization: `Bearer ${token}` } : {} })
  if (response.status === 404) return []
  if (!response.ok) throw new Error(`The CMS answered ${response.status} for the plugins' site parts (${apiUrl}); check SHADE_API_URL and SHADE_API_TOKEN`)
  return await response.json() as PluginPackageSite[]
}

/**
 * Writes each package's site part into `<dir>/<name>/` (emptied first, so a removed package leaves nothing) and
 * returns the entries to import: `<dir>/<name>/site/index.ts` of every package that has one.
 */
export function writePluginSites(sites: readonly PluginPackageSite[], dir: string): { name: string, entry: string }[] {
  rmSync(dir, { recursive: true, force: true })
  const entries: { name: string, entry: string }[] = []
  for (const site of sites) {
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(site.name)) throw new Error(`Not a plugin name: ${site.name}`)
    for (const [path, contents] of Object.entries(site.files)) {
      if (!SAFE_PATH.test(path) || path.split('/').some(part => part === '.' || part === '..')) throw new Error(`The ${site.name} package has a file outside its folder: ${path}`)
      const file = join(dir, site.name, ...path.split('/'))
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, contents)
    }
    const entry = join(dir, site.name, 'site', 'index.ts')
    if (existsSync(entry)) entries.push({ name: site.name, entry })
  }
  return entries
}

/**
 * The virtual module: each plugin's `site/index.ts` exports `components` (block type → Astro component), for the
 * site to know its data and personal blocks `blocks` (their definitions), and may export `head`, an Astro component
 * the layout renders in every page's `<head>` while the plugin is on (decision 0047).
 */
export function pluginSitesModule(entries: readonly { name: string, entry: string }[]): string {
  const imports = entries.map((item, index) => `import * as site${index} from ${JSON.stringify(item.entry.split(sep).join('/'))}`)
  const list = entries.map((item, index) => `  { name: ${JSON.stringify(item.name)}, components: site${index}.components ?? {}, blocks: site${index}.blocks ?? [], head: site${index}.head ?? null }`)
  return [...imports, 'export const pluginSites = [', list.join(',\n'), ']', ''].join('\n')
}

/**
 * The block components of the plugin packages installed on the CMS (decision 0044, roadmap 15.3), compiled with the
 * site: before the build their site parts are fetched from the CMS into `.shade/plugins/` and offered to the site as
 * `virtual:shade/plugin-sites`. A build fails when the CMS can't say which there are; other commands go on without.
 */
export function pluginSites(options: PluginSitesOptions): AstroIntegration {
  return {
    name: 'shade-plugin-sites',
    hooks: {
      'astro:config:setup': async ({ config, command, updateConfig, logger }) => {
        const dir = fileURLToPath(new URL('.shade/plugins/', config.root))
        let entries: { name: string, entry: string }[] = []
        try {
          entries = writePluginSites(await fetchPluginSites(options.apiUrl, options.token, options.fetch), dir)
        } catch (error) {
          if (command === 'build') throw error
          logger.warn(`No plugin packages' blocks: ${error instanceof Error ? error.message : String(error)}`)
        }
        if (command === 'dev') {
          for (const folder of options.devPlugins ?? []) {
            const entry = join(folder, 'site', 'index.ts')
            if (existsSync(entry)) entries.push({ name: basename(folder), entry })
          }
        }
        if (entries.length) logger.info(`Plugin blocks from: ${entries.map(item => item.name).join(', ')}`)
        const code = pluginSitesModule(entries)
        updateConfig({
          vite: {
            plugins: [{
              name: 'shade-plugin-sites',
              resolveId: id => (id === PLUGIN_SITES_MODULE ? `\0${PLUGIN_SITES_MODULE}` : undefined),
              load: id => (id === `\0${PLUGIN_SITES_MODULE}` ? code : undefined)
            }]
          }
        })
      }
    }
  }
}
