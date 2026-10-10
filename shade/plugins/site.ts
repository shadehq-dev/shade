import type { AstroComponent } from '../blocks/astro/components'
import { components as appointments } from './appointments/site'
import { components as commerce } from './commerce/site'
import { components as contactForm } from './contact-form/site'
import { bookingBlock } from './appointments/shared/block'
import { commerceBlocks } from './commerce/shared/blocks'
import { contactFormBlock } from './contact-form/shared/block'

/**
 * The site parts of every plugin: Astro components for their block types. The site registers all of them;
 * blocks of plugins that are off never reach a page, because the API only serves enabled plugins' blocks.
 */
export const pluginBlockComponents: Record<string, AstroComponent> = {
  ...contactForm,
  ...appointments,
  ...commerce
}

/**
 * Their block definitions (browser-safe): the site needs them to know which blocks are data blocks (the product
 * grid) or personal, like core's.
 */
export const pluginBlockDefinitions = [contactFormBlock, bookingBlock, ...commerceBlocks]
