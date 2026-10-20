import { definePlugin } from '@shadestack/plugin-sdk/server'

/**
 * A fixture of SHADE's site tests: one consent category, so the site's consent banner can be tested, and a site part
 * with a head part only (decision 0013).
 * The site tests install it as a package (e2e/site-server.ts, e2e/plugins.ts); no instance ever has it.
 */
export default definePlugin({
  name: 'test-consent',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: one consent category for the site\'s browser tests.',
  consent: {
    categories: [{
      key: 'embed',
      label: { nl: 'Testinsluitingen', en: 'Test embeds' },
      description: { nl: 'Een ingesloten voorbeeld laden, alleen voor de tests.', en: 'Load an embedded example, for the tests only.' }
    }]
  }
})
