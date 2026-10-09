import type { AnyPlugin } from '../platform/plugins/define'
import commerce from './commerce/plugin'
import contactForm from './contact-form/plugin'

/**
 * Every plugin SHADE ships (decision 0011). Each folder holds shared/, server/, admin/ and site/ parts, its
 * migrations and `plugin.ts`, its manifest. Server-only: manifests import tables and services.
 */
export const PLUGINS: readonly AnyPlugin[] = [contactForm, commerce]

/**
 * The plugins that are on. Until client admins switch plugins in the admin (roadmap step 10) this list decides;
 * commerce stays off until its services and payment settings exist.
 */
export const ENABLED_PLUGINS: readonly AnyPlugin[] = [contactForm]
