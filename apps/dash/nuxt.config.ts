// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    '@nuxtjs/i18n',
    '@vueuse/nuxt'
  ],

  // The admin screens are a single-page app, built to static files (`nuxt generate`) that the API (apps/api) serves
  // on its own origin (decision 0003): one origin for the session cookie and passkeys, no CORS. This app has no
  // server code; in development its dev server forwards the API's paths to the API (`pnpm dev` starts both).
  ssr: false,

  // The admin patterns (plan admin-patterns, decision 0012 point 16) keep their own names (`PageHeader`, not
  // `PatternsPageHeader`): modules' screens use them by those names.
  components: [{ path: '~/components/patterns', pathPrefix: false }, '~/components'],

  devtools: {
    enabled: true
  },

  // The brand's favicon (shade-brand): the flat mark, ink or white with the browser's colour scheme; .ico as fallback.
  app: {
    head: {
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'icon', href: '/favicon.ico', sizes: '16x16 32x32 48x48' }
      ]
    }
  },

  css: ['~/assets/css/main.css'],

  runtimeConfig: {
    public: {
      /** Filled at build time by modules/shade-installed-modules.ts. */
      moduleSidebar: [],
      moduleParts: [],
      modulePermissions: [],
      moduleCollections: [],
      moduleTexts: { labels: {}, errors: {} }
    }
  },

  compatibilityDate: '2026-06-30',

  nitro: {
    devProxy: Object.fromEntries(['/api', '/uploads', '/health'].map(path => [path, {
      target: `${process.env.SHADE_API_DEV_URL ?? 'http://localhost:4000'}${path}`,
      // The API checks the Origin of changes against SHADE_ADMIN_URL (else SHADE_API_URL), this dev server's address: pass it on unchanged.
      changeOrigin: false
    }]))
  },

  // Pre-bundle the auth client packages at startup: discovered at runtime otherwise, and their pre-bundling used to
  // trip a `Buffer is not defined` in the dev server (@simplewebauthn/browser's CommonJS build references it).
  vite: {
    optimizeDeps: {
      include: ['better-auth/client', '@better-auth/passkey/client']
    }
  },

  typescript: {
    strict: true,
    tsConfig: {
      compilerOptions: {
        noUncheckedIndexedAccess: true
      },
      // The tests of the app's own code use its auto-imports: checked here, not by scripts/tsconfig.json. So do the tests
      // of core's admin parts (shade/tsconfig.json leaves them out, as it does the parts).
      include: ['../test/app/**/*', '../../../shade/test/features/*/dash/**/*/*', '../../../shade/test/modules/*/*/dash/**/*/*', '../../../shade/test/business/*/dash/**/*/*', '../../../shade/test/modules/content/fields/*/dash/**/*/*']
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

  // Admin text in Dutch and English (decision 0017). The app's own texts are in i18n/locales; every feature and
  // module adds its own locales folder (modules/shade-modules.ts, modules/shade-installed-modules.ts). Each editor's choice
  // is kept in a cookie; the first visit follows the browser.
  i18n: {
    strategy: 'no_prefix',
    defaultLocale: 'en',
    locales: [
      { code: 'en', language: 'en-GB', name: 'English', file: 'en.json' },
      { code: 'nl', language: 'nl-NL', name: 'Nederlands', file: 'nl.json' }
    ],
    // Chosen by app/plugins/dash-locale.ts: the editor's saved choice, else the browser's language.
    detectBrowserLanguage: false
  },

  // Icons come from the installed collections (@iconify-json/*). Never from the Iconify API: a client's admin must
  // not depend on an outside service (AGENTS.md), and the Content-Security-Policy blocks it. The endpoint for icons
  // that are not bundled is served by this dev server in development and by the API in production
  // (apps/api/src/http/controllers/icons.ts); the default one is under /api, which the API owns.
  icon: {
    provider: 'server',
    serverBundle: 'local',
    localApiEndpoint: '/_nuxt_icon',
    fallbackToApi: false
  }
})
