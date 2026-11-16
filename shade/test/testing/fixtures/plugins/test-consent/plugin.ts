import { definePlugin } from '@shadestack/plugin-sdk/server'

/**
 * A fixture of SHADE's site tests: one consent category, so the site's consent banner can be tested, and a site part
 * with a head part only (decision 0009). Its category is written as a plugin with an embedded player would write it
 * (decision 0049 point 9.3): why, the outside host it loads from (one of its site sources), the cookie that host sets
 * and for how long, and that host's privacy statement.
 * The site tests install it as a package (e2e/site-server.ts, e2e/plugins.ts); no instance ever has it.
 */
export default definePlugin({
  name: 'test-consent',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: one consent category for the site\'s browser tests.',
  capabilities: { allowedSources: {}, consent: {} },
  allowedSources: { site: { frame: ['https://embed.example.org'] } },
  consent: {
    categories: [{
      key: 'embed',
      label: { nl: 'Testinsluitingen', en: 'Test embeds' },
      description: { nl: 'Een ingesloten voorbeeld laden, alleen voor de tests.', en: 'Load an embedded example, for the tests only.' },
      purpose: { nl: 'Het voorbeeld tonen dat op de pagina staat.', en: 'Show the example placed on the page.' },
      hosts: ['https://embed.example.org'],
      cookies: [{ name: 'embed_session', firstParty: false, duration: { days: 30 } }, { name: 'shade_test_embed*', firstParty: true, duration: 'session' }],
      privacyUrl: 'https://embed.example.org/privacy',
      // So its choices get receipts (decision 0018 point 6).
      needsProof: true
    }],
    // Its head part waits for this category (decision 0018 point 6).
    head: 'embed'
  }
})
