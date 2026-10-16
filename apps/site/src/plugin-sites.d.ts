/** The plugin packages' site parts (@shadecms/astro, integrations/plugin-sites.ts). */
declare module 'virtual:shade/plugin-sites' {
  import type { registerBlock } from '@shadecms/shade/blocks'
  import type { AstroComponent } from '@shadecms/shade/blocks/astro'

  export const pluginSites: { name: string, components: Record<string, AstroComponent>, blocks: Parameters<typeof registerBlock>[0][], head: AstroComponent | null }[]
}
