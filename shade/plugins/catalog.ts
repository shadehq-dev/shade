import type { AnyPlugin } from '../platform/plugins/define'
import appointments from './appointments/plugin'
import contactForm from './contact-form/plugin'

/**
 * Every plugin SHADE ships (decision 0011). Each folder holds shared/, server/, admin/ and site/ parts, its
 * migrations and `plugin.ts`, its manifest. All of them load on every instance; client admins switch them on and
 * off on the Plugins page (the `plugins` table). Server-only: manifests import tables and services.
 *
 * `commerce/` joins the catalog once its services and payment settings exist (roadmap step 13).
 */
export const PLUGINS: readonly AnyPlugin[] = [contactForm, appointments]
