import { addComponent, addPlugin, addServerHandler, addServerPlugin, createResolver, defineNuxtModule } from '@nuxt/kit'
import type { NuxtModule } from 'nuxt/schema'
import { SERVER_ISLAND_ROUTE, SHADE_ELEMENT_TAGS } from '@shadestack/render/island'

/**
 * The custom elements SHADE's pages hold: the wrappers and the widgets (decision 0017), as `@shadestack/render` lists
 * them. Exactly these: any other `shade-` tag stays a Vue component (`<shade-tree>` and a site's own `Shade…` components
 * written in kebab case).
 */
export const SHADE_ELEMENTS: ReadonlySet<string> = new Set(SHADE_ELEMENT_TAGS)

/** Vue's `isCustomElement` with SHADE's elements added to what the app already said. */
export function shadeCustomElements(previous?: (tag: string) => unknown): (tag: string) => boolean {
  return (tag: string) => SHADE_ELEMENTS.has(tag) || previous?.(tag) === true
}

/**
 * The Nuxt module (decision 0017): `modules: ['@shadestack/nuxt/module']` in `nuxt.config`. Registers `<ShadeTree>`
 * (decision 0017), `<ShadeConsentBanner>` and `<ShadeConsentSettingsLink>` (decision 0018 point 6) everywhere, adds the rendering core's stylesheet, tells Vue which `shade-…` tags are custom elements (`SHADE_ELEMENTS`), and lets Nuxt compile SHADE's packages (they ship
 * TypeScript source), and adds the island route (`GET /shade-island`, under `app.baseURL`) that fills a static page's
 * deferred server islands for the visitor (`SHADE_ISLAND_SECRET`, `SHADE_API_URL`), with a plugin that tells the trees
 * the base path. The read client needs `SHADE_API_URL` and `SHADE_API_TOKEN` on the server (`shadeFromEnv()`). For
 * SHADE's preview and build hook it adds a server plugin that gives the preview page (`/preview`) its headers and
 * Content-Security-Policy, and the rebuild route (`POST /shade-rebuild`, `SHADE_REBUILD_TOKEN`) that clears Nitro's
 * cached pages.
 */
const shadeModule: NuxtModule<{ css: boolean }> = defineNuxtModule({
  meta: { name: '@shadestack/nuxt', configKey: 'shade' },
  defaults: { css: true },
  setup(options: { css: boolean }, nuxt) {
    const { resolve } = createResolver(import.meta.url)
    addComponent({ name: 'ShadeTree', export: 'ShadeTree', filePath: resolve('./tree') })
    // The consent banner and the footer's link to it (decision 0018 point 6).
    addComponent({ name: 'ShadeConsentBanner', export: 'ConsentBanner', filePath: resolve('./consent') })
    addComponent({ name: 'ShadeConsentSettingsLink', export: 'ConsentSettingsLink', filePath: resolve('./consent') })
    if (options.css) nuxt.options.css.push('@shadestack/render/render.css', '@shadestack/client/consent.css')
    // A static page's deferred server islands, rendered per visitor (decision 0017): GET only.
    addServerHandler({ route: SERVER_ISLAND_ROUTE, method: 'get', handler: resolve('./runtime/server/island-route') })
    // Nitro serves it under `app.baseURL`: the trees ask for it there.
    addPlugin(resolve('./runtime/base'))
    // The preview page's headers and policy (decision 0017), from what Nuxt wrote of the page itself.
    addServerPlugin(resolve('./runtime/server/preview-policy'))
    // SHADE's build hook: clears what Nitro cached of the site's pages. POST only, with the site's rebuild token.
    addServerHandler({ route: '/shade-rebuild', method: 'post', handler: resolve('./runtime/server/rebuild-route') })
    // SHADE's widgets and islands' wrappers are custom elements, not Vue components.
    nuxt.options.vue.compilerOptions.isCustomElement = shadeCustomElements(nuxt.options.vue.compilerOptions.isCustomElement)
    nuxt.options.build.transpile.push('@shadestack/client', '@shadestack/core', '@shadestack/nuxt', '@shadestack/render', '@shadestack/tree', '@shadestack/expressions', '@shadestack/styles', '@shadestack/interactions')
  }
})

export default shadeModule
