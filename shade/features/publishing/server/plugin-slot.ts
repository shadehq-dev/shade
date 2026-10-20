import { repeatProblems } from '../../../platform/plugins/names'
import { registerPluginSlot } from '../../../platform/plugins/slots'
import { clearPluginReads, CORE_READ_SEGMENTS, CORE_SITE_KEYS, readSegment, readSegmentOwner, registerPluginRead, type PluginRead } from './read-api'
import { clearRebuildTargets, registerRebuildTarget, type RebuildTarget } from './rebuild'

declare module '../../../platform/plugins/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadePlugin<N extends string = string> {
    /**
     * Read models under `/api/v1/content` and parts of the site data (decision 0059), served like core's own: a read or
     * build token, as the plugin's reader (its `uses`, reading only). Listed on the consent screen.
     */
    read?: PluginRead
    /**
     * What the plugin rebuilds when the frontends rebuild (decision 0059): called once per gathered burst of rebuild
     * requests, while the plugin is on, with the system's context made for the plugin (the website plugin calls the
     * site's deploy webhook, a secret setting, and keeps its deploy log). Listed on the consent screen.
     */
    rebuild?: RebuildTarget
  }
}

/** A read path: `/` and kebab segments or `:name` ones, at most 6, ASCII. */
const READ_PATH = /^(?:\/(?:[a-z0-9][a-z0-9.-]{0,63}|:[a-z][A-Za-z0-9]{0,31})){1,6}$/
/** A site data key: camelCase. */
const SITE_KEY = /^[a-z][A-Za-z0-9]{0,39}$/

registerPluginSlot({
  key: 'read',
  validate: (plugin, problems) => {
    const read = plugin.read as unknown
    if (read === undefined) return
    if (!read || typeof read !== 'object' || Array.isArray(read)) {
      problems.push('read must be { routes?, site? }')
      return
    }
    const { routes, site } = read as PluginRead
    for (const key of Object.keys(read)) if (key !== 'routes' && key !== 'site') problems.push(`read.${key} is not a part SHADE knows`)
    for (const route of Array.isArray(routes) ? routes : []) {
      if (typeof route?.path !== 'string' || !READ_PATH.test(route.path)) {
        problems.push(`read route "${String(route?.path)}": a path such as /pages/by-slug, lowercase segments or :names`)
        continue
      }
      if (CORE_READ_SEGMENTS.has(readSegment(route.path))) problems.push(`read route ${route.path}: /api/v1/content/${readSegment(route.path)} is core's`)
      if (readSegment(route.path).startsWith(':')) problems.push(`read route ${route.path}: its first segment names it, it can't be a :name`)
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
  // A first segment or a site key another plugin claimed (its own, from an earlier load, is the catalog loading again).
  conflicts: (plugin) => {
    const found: string[] = []
    for (const route of plugin.read?.routes ?? []) {
      const owner = readSegmentOwner(readSegment(route.path))
      if (owner && owner !== plugin.name) found.push(`read route ${route.path}: /api/v1/content/${readSegment(route.path)} is the ${owner} plugin's`)
    }
    return found
  },
  validateAll: (plugins, problems) => {
    const segments = new Map<string, string>()
    const keys = new Map<string, string>()
    for (const plugin of plugins) {
      for (const segment of new Set((plugin.read?.routes ?? []).map(route => readSegment(route.path)))) {
        const other = segments.get(segment)
        if (other && other !== plugin.name) problems.push(`The ${plugin.name} and ${other} plugins both serve /api/v1/content/${segment}`)
        segments.set(segment, plugin.name)
      }
      for (const key of plugin.read?.site?.keys ?? []) {
        const other = keys.get(key)
        if (other && other !== plugin.name) problems.push(`The ${plugin.name} and ${other} plugins both give the site data's "${key}"`)
        keys.set(key, plugin.name)
      }
    }
  },
  reset: () => clearPluginReads(),
  register: (plugin) => {
    if (plugin.read) registerPluginRead(plugin.name, plugin.read)
  },
  abilities: plugin => ({
    readRoutes: [
      ...(plugin.read?.routes ?? []).map(route => `GET /api/v1/content${route.path}`),
      ...(plugin.read?.site?.keys ?? []).map(key => `site ${key}`)
    ]
  })
})

registerPluginSlot({
  key: 'rebuild',
  validate: (plugin, problems) => {
    if (plugin.rebuild !== undefined && typeof plugin.rebuild !== 'function') problems.push('rebuild must be a function (ctx, burst)')
  },
  reset: () => clearRebuildTargets(),
  register: (plugin) => {
    if (plugin.rebuild) registerRebuildTarget(plugin.name, plugin.rebuild)
  },
  abilities: plugin => (plugin.rebuild ? { rebuilds: ['rebuild'] } : {})
})
