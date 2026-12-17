import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { CodePurpose } from '../shared/codes.ts'
import { registerLinkTheme, unregisterLinkThemes } from './landing.ts'
import { registerLinkPurpose, unregisterLinkPurposes, type LinkPurpose } from './links.ts'

/*
 * The manifest part `links` (decision 0002 point 21.8): the purposes of a module's signed links, each saying what its
 * links show and do as data, and, for the module that styles the site, the theme of SHADE's own link page. Listed in
 * `exports/manifest-parts.ts`.
 */

export interface ModuleLinks {
  /** The module's link purposes (`appointment-cancel`): what a link shows (`view`) and does (`redeem`). */
  purposes?: Record<string, LinkPurpose>
  /**
   * CSS variables for SHADE's own link page (`--color-background`, `--color-text`, `--color-primary`,
   * `--color-primary-contrast`, `--color-border`, `--font-body`, `--radius`): the site's theme, so a link's page looks
   * like the site. The website module gives its theme here.
   */
  theme?: (ctx: ServiceContext) => Promise<string>
}

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /** Signed links' purposes and the link page's theme (decision 0002 point 21.8). */
    links?: ModuleLinks
  }
}

let registered: string[] = []

registerManifestPart({
  key: 'links',
  validate: (plugin, problems) => {
    for (const [purpose, handler] of Object.entries(plugin.links?.purposes ?? {})) {
      if (!CodePurpose.safeParse(purpose).success) problems.push(`links: "${purpose}" is not a purpose (lower case letters, digits, dots and hyphens)`)
      if (typeof handler?.view !== 'function' || typeof handler.redeem !== 'function') problems.push(`links: "${purpose}" needs view and redeem`)
    }
    if (plugin.links?.theme !== undefined && typeof plugin.links.theme !== 'function') problems.push('links: theme is a function')
  },
  reset: () => {
    for (const name of registered) unregisterLinkPurposes(name)
    unregisterLinkThemes()
    registered = []
  },
  register: (plugin) => {
    if (!plugin.links) return
    for (const [purpose, handler] of Object.entries(plugin.links.purposes ?? {})) registerLinkPurpose(plugin.name, purpose, handler)
    if (plugin.links.theme) registerLinkTheme(plugin.name, plugin.links.theme)
    registered.push(plugin.name)
  }
})
