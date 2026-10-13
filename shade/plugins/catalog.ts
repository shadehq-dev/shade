import type { AnyPlugin } from '../platform/plugins/define'
import appointments from './appointments/plugin'
import commerce from './commerce/plugin'
import testConsent from './test-consent/plugin'

/**
 * Every plugin SHADE ships (decision 0011). Each folder holds shared/, server/, admin/ and site/ parts, its
 * migrations and `plugin.ts`, its manifest. All of them load on every instance; client admins switch them on and
 * off on the Plugins page (the `plugins` table). Server-only: manifests import tables and services.
 */
export const PLUGINS: readonly AnyPlugin[] = [appointments, commerce]

/**
 * Plugins for SHADE's own browser tests, loaded next to `PLUGINS` only when the CMS starts with
 * `SHADE_TEST_PLUGINS=true` (the site tests). Never on a client's instance otherwise.
 */
export const TEST_PLUGINS: readonly AnyPlugin[] = [testConsent]
