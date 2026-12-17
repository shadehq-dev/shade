import { repeatProblems } from '../../../../kernel/modules/names.ts'
import * as z from 'zod'
import { derivedLinesOf, registerCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import { clearModuleReads, CORE_READ_SEGMENTS, CORE_SITE_KEYS, moduleReadPath, registerModuleRead, type ModuleRead } from './read-api.ts'
import { clearRebuildTargets, registerRebuildTarget, type RebuildTarget } from './rebuild.ts'
import { registerPreviewSets, unregisterPreviewSets, type PreviewSets } from './preview-sets.ts'

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * Read models under the module's prefix, `/api/v1/content/<name>`, and parts of the site data (decision 0012), served
     * like core's own: a read or build token, as the module's reader (its `uses`, reading only). Listed on the consent
     * screen.
     */
    read?: ModuleRead
    /**
     * What the module rebuilds when the frontends rebuild (decision 0012): called once per gathered burst of rebuild
     * requests, while the module is on, with the system's context made for the module (the website module calls the
     * site's build hook, a secret setting, and keeps its builds). Listed on the consent screen.
     */
    rebuild?: RebuildTarget
    /**
     * Version sets a preview link can show (E4 point 4; experimental): what the module would publish together, by a
     * subject of its own (a release's id). `createSetPreview(ctx, { subject })` makes the link; at every read, core asks
     * this function as the link's maker, in the module's context (check your own read action first), and shows the
     * items as the frontends would get them; null when the set is gone (the link shows nothing). Trusted modules only.
     */
    previewSets?: PreviewSets
  }
}

/** The modules whose preview sets this feature part registered, so a new load can forget them. */
let previewSetModules: string[] = []

/** A read path: `/` and kebab segments or `:name` ones, at most 6, ASCII. */
const READ_PATH = /^(?:\/(?:[a-z0-9][a-z0-9.-]{0,63}|:[a-z][A-Za-z0-9]{0,31})){1,6}$/
/** A site data key: camelCase. */
const SITE_KEY = /^[a-z][A-Za-z0-9]{0,39}$/

registerManifestPart({
  key: 'read',
  validate: (plugin, problems) => {
    const read = plugin.read as unknown
    if (read === undefined) return
    if (!read || typeof read !== 'object' || Array.isArray(read)) {
      problems.push('read must be { routes?, site? }')
      return
    }
    const { routes, site } = read as ModuleRead
    for (const key of Object.keys(read)) if (key !== 'routes' && key !== 'site') problems.push(`read.${key} is not a part SHADE knows`)
    // The module's name is its read models' prefix: never one of core's read routes.
    if (Array.isArray(routes) && routes.length && CORE_READ_SEGMENTS.has(plugin.name)) problems.push(`read routes: /api/v1/content/${plugin.name} is core's, so a module named ${plugin.name} serves no read models`)
    for (const route of Array.isArray(routes) ? routes : []) {
      if (typeof route?.path !== 'string' || !READ_PATH.test(route.path)) {
        problems.push(`read route "${String(route?.path)}": a path such as /pages/by-slug, lowercase segments or :names`)
        continue
      }
      if (typeof route.handler !== 'function') problems.push(`read route ${route.path} needs a handler`)
      if (typeof route.summary !== 'string' || !route.summary) problems.push(`read route ${route.path} needs a summary for the API's document`)
    }
    if (routes !== undefined && !Array.isArray(routes)) problems.push('read.routes must be a list')
    problems.push(...repeatProblems('read route', (Array.isArray(routes) ? routes : []).map(route => String(route?.path))))
    if (site !== undefined) {
      if (!site || !Array.isArray(site.keys) || typeof site.read !== 'function') problems.push('read.site must be { keys, read }')
      else {
        for (const key of site.keys) {
          if (typeof key !== 'string' || !SITE_KEY.test(key)) problems.push(`read.site key "${String(key)}" must be camelCase`)
          else if (CORE_SITE_KEYS.has(key)) problems.push(`read.site key "${key}" is core's`)
        }
        problems.push(...repeatProblems('read.site key', site.keys as string[]))
      }
    }
  },
  // Read routes never meet: each module's are under its own prefix. Site keys share one object, so one module each.
  validateAll: (plugins, problems) => {
    const keys = new Map<string, string>()
    for (const plugin of plugins) {
      for (const key of plugin.read?.site?.keys ?? []) {
        const other = keys.get(key)
        if (other && other !== plugin.name) problems.push(`The ${plugin.name} and ${other} plugins both give the site data's "${key}"`)
        keys.set(key, plugin.name)
      }
    }
  },
  reset: () => clearModuleReads(),
  register: (plugin) => {
    if (plugin.read) registerModuleRead(plugin.name, plugin.read)
  },
  // On the consent screen, under the content capability: what it serves under /api/v1/content and the site data.
  capabilityLines: (plugin) => {
    const lines = [
      ...(plugin.read?.routes ?? []).map(route => `GET /api/v1/content${moduleReadPath(plugin.name, route.path)}`),
      ...(plugin.read?.site?.keys ?? []).map(key => `site ${key}`)
    ]
    return lines.length ? { content: lines } : {}
  }
})

registerManifestPart({
  key: 'rebuild',
  validate: (plugin, problems) => {
    if (plugin.rebuild !== undefined && typeof plugin.rebuild !== 'function') problems.push('rebuild must be a function (ctx, burst)')
  },
  reset: () => clearRebuildTargets(),
  register: (plugin) => {
    if (plugin.rebuild) registerRebuildTarget(plugin.name, plugin.rebuild)
  },
  capabilityLines: plugin => (plugin.rebuild ? { rebuild: ['rebuild'] } : {})
})

registerManifestPart({
  key: 'previewSets',
  validate: (plugin, problems) => {
    if (plugin.previewSets !== undefined && typeof plugin.previewSets !== 'function') problems.push('previewSets must be a function (ctx, subject)')
  },
  reset: () => {
    unregisterPreviewSets(previewSetModules)
    previewSetModules = []
  },
  register: (plugin) => {
    if (!plugin.previewSets) return
    registerPreviewSets(plugin.name, plugin.previewSets)
    previewSetModules.push(plugin.name)
  }
  // An untrusted module with this part is refused: it needs no capability an untrusted module may have.
})

// The content capability (decision 0011 point 11): untrusted modules read published content (the bridge); trusted ones
// also serve read models and site data keys (lines). Optional only while it serves nothing.
registerCapability<Record<string, never>>({
  name: 'content',
  sandboxName: 'content:read',
  untrusted: (_params, lines) => (lines.length ? [`an untrusted module may only read content, not serve it: ${lines.join(', ')}`] : []),
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'content'),
  canBeOptional: lines => lines.length === 0,
  available: () => true
})

// The rebuild capability: it takes part in every rebuild of the frontends. Trusted modules only, never optional.
registerCapability<Record<string, never>>({
  name: 'rebuild',
  untrusted: false,
  params: z.strictObject({}),
  lines: plugin => derivedLinesOf(plugin, 'rebuild'),
  canBeOptional: false,
  available: () => true
})
