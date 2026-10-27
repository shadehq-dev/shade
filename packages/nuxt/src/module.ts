import { addComponent, createResolver, defineNuxtModule } from '@nuxt/kit'

/**
 * The custom elements SHADE's pages hold: the islands' wrapper and the widgets (decision 0017). Exactly these: any
 * other `shade-` tag stays a Vue component (`<shade-tree>`, `<shade-blocks>` and a site's own `Shade…` components
 * written in kebab case).
 */
export const SHADE_ELEMENTS: ReadonlySet<string> = new Set(['shade-island', 'shade-code', 'shade-dialog', 'shade-tabs', 'shade-menu'])

/** Vue's `isCustomElement` with SHADE's elements added to what the app already said. */
export function shadeCustomElements(previous?: (tag: string) => unknown): (tag: string) => boolean {
  return (tag: string) => SHADE_ELEMENTS.has(tag) || previous?.(tag) === true
}

/**
 * The Nuxt module (decision 0017): `modules: ['@shadestack/nuxt/module']` in `nuxt.config`. Registers `<ShadeBlocks>`,
 * `<ShadePreview>` and `<ShadeTree>` (decision 0017) everywhere, adds the blocks' and the rendering core's
 * stylesheets, tells Vue which `shade-…` tags are custom elements (`SHADE_ELEMENTS`), and lets Nuxt compile SHADE's packages (they ship
 * TypeScript source). The read client needs `SHADE_API_URL` and `SHADE_API_TOKEN` on the server (`shadeFromEnv()`).
 */
export default defineNuxtModule({
  meta: { name: '@shadestack/nuxt', configKey: 'shade' },
  defaults: { css: true },
  setup(options: { css: boolean }, nuxt) {
    const { resolve } = createResolver(import.meta.url)
    for (const name of ['ShadeBlocks', 'ShadePreview']) addComponent({ name, export: name, filePath: resolve('./components') })
    addComponent({ name: 'ShadeTree', export: 'ShadeTree', filePath: resolve('./tree') })
    if (options.css) nuxt.options.css.push('@shadestack/client/blocks.css', '@shadestack/render/render.css')
    // SHADE's widgets and islands' wrappers are custom elements, not Vue components.
    nuxt.options.vue.compilerOptions.isCustomElement = shadeCustomElements(nuxt.options.vue.compilerOptions.isCustomElement)
    nuxt.options.build.transpile.push('@shadestack/client', '@shadestack/core', '@shadestack/nuxt', '@shadestack/render', '@shadestack/tree', '@shadestack/expressions', '@shadestack/styles')
  }
})
