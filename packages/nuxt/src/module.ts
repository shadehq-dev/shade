import { addComponent, createResolver, defineNuxtModule } from '@nuxt/kit'

/**
 * The Nuxt module (decision 0042): `modules: ['@shadecms/nuxt/module']` in `nuxt.config`. Registers `<ShadeBlocks>` and
 * `<ShadePreview>` everywhere, adds the blocks' stylesheet, and lets Nuxt compile SHADE's packages (they ship
 * TypeScript source). The read client needs `SHADE_API_URL` and `SHADE_API_TOKEN` on the server (`shadeFromEnv()`).
 */
export default defineNuxtModule({
  meta: { name: '@shadecms/nuxt', configKey: 'shade' },
  defaults: { css: true },
  setup(options: { css: boolean }, nuxt) {
    const { resolve } = createResolver(import.meta.url)
    for (const name of ['ShadeBlocks', 'ShadePreview']) addComponent({ name, export: name, filePath: resolve('./components') })
    if (options.css) nuxt.options.css.push('@shadecms/client/blocks.css')
    nuxt.options.build.transpile.push('@shadecms/client', '@shadecms/shade', '@shadecms/nuxt')
  }
})
