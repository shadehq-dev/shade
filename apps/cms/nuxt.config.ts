// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    '@vueuse/nuxt'
  ],

  // The admin is a static single-page app (`nuxt generate`). The API is apps/api, which also
  // serves these files in production, so the admin and API share one origin (session cookie, no CORS).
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

  // Development: forward API and upload requests to apps/api (`pnpm --filter @shadecms/api dev`).
  nitro: {
    devProxy: {
      '/api': { target: `${process.env.SHADE_API_DEV_URL ?? 'http://localhost:4000'}/api`, changeOrigin: true },
      '/uploads': { target: `${process.env.SHADE_API_DEV_URL ?? 'http://localhost:4000'}/uploads`, changeOrigin: true }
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
