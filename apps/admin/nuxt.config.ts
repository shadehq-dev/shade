// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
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
      /** Filled at build time by modules/shade-modules.ts. */
      moduleSidebar: [],
      modulePermissions: [],
      moduleCollections: []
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
  }
})
