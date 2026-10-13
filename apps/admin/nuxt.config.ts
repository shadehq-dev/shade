// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    '@nuxtjs/i18n',
    '@vueuse/nuxt'
  ],

  // The admin screens are a single-page app. The API (server/app, Hono) runs in this app's server:
  // server/routes passes /api, /uploads and /health to it, so admin and API share one origin (session cookie, no CORS).
  ssr: false,

  devtools: {
    enabled: true
  },

  css: ['~/assets/css/main.css'],

  runtimeConfig: {
    public: {
      /** Filled at build time by modules/shade-plugins.ts. */
      pluginSidebar: [],
      pluginPermissions: [],
      pluginCollections: []
    }
  },

  compatibilityDate: '2026-06-30',

  typescript: {
    strict: true,
    tsConfig: {
      compilerOptions: {
        noUncheckedIndexedAccess: true
      }
    }
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  },

  // Admin text in Dutch and English (decision 0019). The app's own texts are in i18n/locales; every feature and
  // module adds its own locales folder (modules/shade-features.ts, modules/shade-plugins.ts). Each editor's choice
  // is kept in a cookie; the first visit follows the browser.
  i18n: {
    strategy: 'no_prefix',
    defaultLocale: 'en',
    locales: [
      { code: 'en', language: 'en-GB', name: 'English', file: 'en.json' },
      { code: 'nl', language: 'nl-NL', name: 'Nederlands', file: 'nl.json' }
    ],
    // Chosen by app/plugins/admin-locale.ts: the editor's saved choice, else the browser's language.
    detectBrowserLanguage: false
  },

  // Icons come from the installed collections (@iconify-json/*), served by this app. Never from the Iconify API: a
  // client's admin must not depend on an outside service (CLAUDE.md), and the Content-Security-Policy blocks it.
  // The default endpoint is under /api, which the Hono app owns, so the icons get their own path.
  icon: {
    provider: 'server',
    serverBundle: 'local',
    localApiEndpoint: '/_nuxt_icon',
    fallbackToApi: false
  }
})
