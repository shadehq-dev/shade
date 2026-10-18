import { addComponent, createResolver, defineNuxtModule } from '@nuxt/kit'

/**
 * The Nuxt module (decision 0042): `modules: ['@shadecms/nuxt/module']` in `nuxt.config`. Registers `<ShadeBlocks>`,
 * `<ShadePreview>` and `<ShadeTree>` (decision 0063) everywhere, adds the blocks' and the rendering core's
 * stylesheets, tells Vue that `shade-…` tags are custom elements, and lets Nuxt compile SHADE's packages (they ship
 * TypeScript source). The read client needs `SHADE_API_URL` and `SHADE_API_TOKEN` on the server (`shadeFromEnv()`).
 */
export default defineNuxtModule({
  meta: { name: '@shadecms/nuxt', configKey: 'shade' },
  defaults: { css: true },
  setup(options: { css: boolean }, nuxt) {
    const { resolve } = createResolver(import.meta.url)
    for (const name of ['ShadeBlocks', 'ShadePreview']) addComponent({ name, export: name, filePath: resolve('./components') })
    addComponent({ name: 'ShadeTree', export: 'ShadeTree', filePath: resolve('./tree') })
    if (options.css) nuxt.options.css.push('@shadecms/client/blocks.css', '@shadecms/render/render.css')
    // SHADE's widgets and islands' wrappers are custom elements, not Vue components.
    const isCustomElement = nuxt.options.vue.compilerOptions.isCustomElement
    nuxt.options.vue.compilerOptions.isCustomElement = (tag: string) => tag.startsWith('shade-') || (isCustomElement?.(tag) ?? false)
    nuxt.options.build.transpile.push('@shadecms/client', '@shadecms/shade', '@shadecms/nuxt', '@shadecms/render', '@shadecms/tree', '@shadecms/expressions', '@shadecms/styles')
  }
})
