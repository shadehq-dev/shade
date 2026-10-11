import type { AstroComponent } from '../blocks/astro/components'
import { components as appointments } from './appointments/site'
import { components as contactForm } from './contact-form/site'

/**
 * The site parts of every plugin: Astro components for their block types. The site registers all of them;
 * blocks of plugins that are off never reach a page, because the API only serves enabled plugins' blocks.
 */
export const pluginBlockComponents: Record<string, AstroComponent> = {
  ...contactForm,
  ...appointments
}
