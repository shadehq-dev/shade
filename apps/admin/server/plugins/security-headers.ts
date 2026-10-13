import { useShade } from '../app/instance'
import { pluginContentSources } from '@shadecms/shade/plugins'
import { adminPolicy } from '../app/http/csp'

/**
 * Security headers for the admin screens, which Nuxt serves (the API's answers get theirs in the Hono app): a
 * Content-Security-Policy with the hashes of the page's own inline scripts (app/http/csp.ts), and the same basic
 * headers as the API.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:response', (response) => {
    if (typeof response.body !== 'string') return
    const { config } = useShade()
    response.headers = {
      ...response.headers,
      'content-security-policy': adminPolicy({ html: response.body, mediaBaseUrl: config.storageBaseUrl, siteOrigin: config.siteOrigin, sources: pluginContentSources('admin') }),
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer'
    }
  })
})
