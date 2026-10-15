import { definePlugin } from '@shadecms/plugin-sdk/server'

/**
 * For SHADE's own browser tests only: one consent category, nothing else, so the site's consent banner can be tested
 * (no shipped plugin declares a category yet). Not in `PLUGINS`: the CMS loads it only when started with
 * `SHADE_TEST_PLUGINS=true` (`TEST_PLUGINS` in the catalog), which the site tests do. It has no tables, routes or
 * screens, so being in the image costs nothing and does nothing.
 */
export default definePlugin({
  name: 'test-consent',
  version: '0.1.0',
  shade: '^0.1.0',
  description: 'Test only: one consent category for the site\'s browser tests.',
  consent: {
    categories: [{
      key: 'embed',
      label: { nl: 'Testinsluitingen', en: 'Test embeds' },
      description: { nl: 'Een ingesloten voorbeeld laden, alleen voor de tests.', en: 'Load an embedded example, for the tests only.' }
    }]
  }
})
