/**
 * Block components of the modules enabled in packages/config/src/modules.ts.
 * Keep this list in sync with that file: a module block without a component is hidden on the site.
 */
import { registerBlockComponents } from '@shadecms/shade/blocks/astro'
import { components as contactForm } from '@shadecms/contact-form/astro'

registerBlockComponents(contactForm)
