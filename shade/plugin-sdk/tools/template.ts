import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { validatePlugin } from '../../kernel/plugins/loader'
import { SHADE_VERSION } from '../../kernel/version'

/*
 * A new plugin repository (decision 0007; roadmap 15.1): `shade-plugin init <name>` writes a plugin that
 * loads in development mode, passes validation and packages as it is. It shows the parts a plugin has: a permission,
 * a public route and a signed-in one, a service starting with its permission check, an admin page with texts in
 * English and Dutch, and a test. Placeholders in the files below: __NAME__ (kebab-case), __CAMEL__, __PASCAL__,
 * __TITLE__, __SHADE__ (the SHADE range), __SDK__ (where the SDK comes from) and __SDKNOTE__ (the README's words on it).
 */

/**
 * Where the SDK comes from, and the README's words on it (decision 0009). With a registry: the published SDK of this
 * SHADE version (the SDK's version is SHADE's), from that registry only (`.npmrc`). Without one: the workspace's own
 * SDK (`workspace:^`), never a bare range, which pnpm would look up on the public npm registry, where anyone could
 * publish under the name.
 */
function sdkSource(registry: boolean): { dependency: string, note: string } {
  if (registry) {
    return {
      dependency: `^${SHADE_VERSION}`,
      note: [
        `\`@shadestack/plugin-sdk\` ^${SHADE_VERSION} comes from the package registry (decision 0020), which needs a`,
        'token: `.npmrc` names the registry for `@shadestack`, and `SHADE_REGISTRY_TOKEN` in your environment signs in.'
      ].join('\n')
    }
  }
  return {
    dependency: 'workspace:^',
    note: [
      '`@shadestack/plugin-sdk` is the SHADE workspace\'s own (`workspace:^`): this repository works inside `shade-workspace`.',
      'To work on it outside, run `shade-plugin init` again with `--registry <RG Digital\'s registry>`, or set the',
      `dependency to ^${SHADE_VERSION} and add the \`.npmrc\` that command writes.`
    ].join('\n')
  }
}

const FILES: Record<string, string> = {
  'package.json': `{
  "name": "shade-plugin-__NAME__",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "description": "__TITLE__: a SHADE plugin.",
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc --noEmit",
    "package": "shade-plugin build --out dist"
  },
  "dependencies": {
    "@shadestack/plugin-sdk": "__SDK__"
  },
  "devDependencies": {
    "typescript": "^6.0.3",
    "vitest": "^5.0.2"
  }
}
`,
  '.gitignore': `node_modules
dist
.data
*.pem
.env
.env.*
!.env.example
`,
  'tsconfig.json': `{
  "compilerOptions": {
    "target": "ES2023",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["**/*.ts"],
  "exclude": ["node_modules", "dist"]
}
`,
  'README.md': `# __TITLE__

A SHADE plugin (\`__NAME__\`). It uses SHADE only through \`@shadestack/plugin-sdk\`, and works with SHADE __SHADE__.

## The SDK
__SDKNOTE__ Its names are a promise (decision 0009): its \`CHANGELOG.md\` says what each SHADE version added,
deprecated or removed.

## Working on it
In the SHADE workspace (\`shade-workspace\`, with this repository under \`plugins/\`), list its folder in SHADE's
\`.env\` and start SHADE:

\`\`\`
SHADE_DEV_PLUGINS=../plugins/__NAME__
pnpm dev
\`\`\`

SHADE loads it as if it were installed: its routes, permissions, admin page and texts. Switch it on under
*Plugins* in the admin. Its admin page is at \`/plugins/__NAME__/__NAME__\`.

\`\`\`
pnpm test        # its tests
pnpm typecheck
\`\`\`

## Releasing it
\`\`\`
pnpm package                                           # dist/__NAME__-<version>.shade-plugin.json
pnpm exec shade-plugin sign dist/__NAME__-<version>.shade-plugin.json --name <key name> --key <private key file>
\`\`\`

An instance installs the signed package when it trusts the key (\`SHADE_TRUSTED_PLUGIN_KEYS\`). Keep the private key
out of this repository; in CI it is the secret \`SHADE_PLUGIN_SIGNING_KEY\`. Raise \`version\` in \`plugin.ts\` and
\`package.json\` for every release, and \`shade\` when it needs a newer SHADE.

See *Writing a plugin* in the SHADE docs for everything a manifest can declare.
`,
  'plugin.ts': `import { definePlugin } from '@shadestack/plugin-sdk/server'
import { ACTIONS } from './shared/schema'
import { routes } from './server/routes'

export * from './shared/schema'

/** __TITLE__. */
export default definePlugin({
  name: '__NAME__',
  version: '0.1.0',
  shade: '__SHADE__',
  description: '__TITLE__.',

  // What it may do (decision 0008): its routes are the http capability. shade-plugin build refuses a manifest whose
  // parts need one it does not declare; \`shade-plugin capabilities\` prints what it needs.
  capabilities: { http: {} },

  settings: {
    fields: [
      { kind: 'text', name: 'greeting', label: '__CAMEL__.settings.greeting', help: '__CAMEL__.settings.greetingHelp', maxLength: 120 }
    ]
  },

  server: { routes },

  admin: {
    locales: 'admin/locales',
    pages: [
      { path: '/plugins/__NAME__/__NAME__', name: '__NAME__', file: 'admin/__PASCAL__Page.vue' }
    ],
    sidebar: [
      { label: '__CAMEL__.sidebar', icon: 'i-lucide-puzzle', to: '/plugins/__NAME__/__NAME__', requires: '__NAME__.read' }
    ]
  },

  permissions: {
    actions: ACTIONS,
    grants: { editor: ['__NAME__.read'] }
  }
})
`,
  'plugin.test.ts': `import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkPluginTexts, validatePlugin } from '@shadestack/plugin-sdk/testing'
import plugin from './plugin'
import { greetingOf } from './server/service'

describe('__NAME__', () => {
  it('is a valid plugin', () => {
    expect(() => validatePlugin(plugin)).not.toThrow()
  })

  it('has its texts in English and Dutch', () => {
    expect(checkPluginTexts(plugin, fileURLToPath(new URL('.', import.meta.url)))).toEqual([])
  })

  it('greets with the greeting from its settings, or a default', () => {
    expect(greetingOf({ greeting: 'Goedemorgen' })).toBe('Goedemorgen')
    expect(greetingOf({})).toBe('Hello')
  })
})
`,
  'shared/schema.ts': `/** The plugin's permission names; the loader registers them (manifest \`permissions\`). */
export const ACTIONS = ['__NAME__.read'] as const

declare module '@shadestack/plugin-sdk/shared' {
  interface ActionRegistry {
    '__NAME__.read': true
  }
}
`,
  'server/routes.ts': `import type { PluginRoute } from '@shadestack/plugin-sdk/server'
import { greeting, status } from './service'

/**
 * Thin: parse, call the service, return. \`public\` routes are served at /api/v1/visitor/__NAME__/*, the others at
 * /api/plugins/__NAME__/* for signed-in editors.
 */
export const routes: PluginRoute[] = [
  { method: 'GET', path: '/hello', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: ctx => greeting(ctx) },
  { method: 'GET', path: '/status', handler: ctx => status(ctx) }
]
`,
  'server/service.ts': `import { assertCan, getPluginSettings, type ServiceContext } from '@shadestack/plugin-sdk/server'

/** The greeting from the plugin's settings, or a default. */
export function greetingOf(settings: Record<string, unknown>): string {
  return typeof settings.greeting === 'string' && settings.greeting.trim() ? settings.greeting.trim() : 'Hello'
}

/** **Public**: the greeting visitors see. */
export async function greeting(ctx: ServiceContext): Promise<{ greeting: string }> {
  return { greeting: greetingOf(await getPluginSettings(ctx, '__NAME__')) }
}

/** What the admin page shows. Permission \`__NAME__.read\`, the first line of every service that isn't public. */
export async function status(ctx: ServiceContext): Promise<{ greeting: string, checkedAt: string }> {
  assertCan(ctx.actor, '__NAME__.read')
  return { greeting: greetingOf(await getPluginSettings(ctx, '__NAME__')), checkedAt: new Date().toISOString() }
}
`,
  'admin/__PASCAL__Page.vue': `<script setup lang="ts">
// Nuxt UI components and the admin's composables are auto-imported, as in SHADE's own admin screens.
const { t } = useI18n()
useSeoMeta({ title: () => t('__CAMEL__.title') })

const { data } = await useFetch<{ greeting: string, checkedAt: string }>('/api/plugins/__NAME__/status')
</script>

<template>
  <UDashboardPanel id="__NAME__">
    <template #header>
      <UDashboardNavbar :title="t('__CAMEL__.title')" />
    </template>
    <template #body>
      <UCard>
        <p>{{ t('__CAMEL__.intro') }}</p>
        <p v-if="data" class="mt-2 font-medium">
          {{ data.greeting }}
        </p>
      </UCard>
    </template>
  </UDashboardPanel>
</template>
`,
  'admin/locales/en.json': `{
  "__CAMEL__": {
    "title": "__TITLE__",
    "sidebar": "__TITLE__",
    "intro": "Visitors are greeted with:",
    "settings": {
      "greeting": "Greeting",
      "greetingHelp": "What visitors are greeted with. Empty: Hello."
    }
  }
}
`,
  'admin/locales/nl.json': `{
  "__CAMEL__": {
    "title": "__TITLE__",
    "sidebar": "__TITLE__",
    "intro": "Bezoekers worden begroet met:",
    "settings": {
      "greeting": "Begroeting",
      "greetingHelp": "Waarmee bezoekers worden begroet. Leeg: Hello."
    }
  }
}
`
}

const words = (name: string) => name.split('-')
const capitalised = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/**
 * The `.npmrc` of a plugin repository: where the SDK comes from (the package registry, decision 0020), and
 * its token from the environment, never written down.
 */
export function registryConfig(registry: string): string {
  const url = new URL(registry)
  if (url.protocol !== 'https:') throw new Error(`The registry must be an https:// address, not ${registry}`)
  const path = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`
  return `@shadestack:registry=${url.origin}${path}\n//${url.host}${path}:_authToken=\${SHADE_REGISTRY_TOKEN}\n`
}

/**
 * Writes a new plugin repository for `name` into `dir` (which must not exist yet); returns the files written.
 * Refuses a name a plugin may not have (validatePlugin's rules: kebab-case, not one of core's). With `registry` its
 * `package.json` depends on the published SDK of this SHADE version and an `.npmrc` installs it from there (decision
 * 0020); without, on the workspace's SDK (`sdkSource`).
 */
export function createPluginRepository(name: string, dir: string, options: { registry?: string } = {}): string[] {
  const npmrc = options.registry ? registryConfig(options.registry) : undefined
  validatePlugin({ name, version: '0.1.0', description: name })
  if (existsSync(dir)) throw new Error(`${dir} already exists`)
  const pascal = words(name).map(capitalised).join('')
  const sdk = sdkSource(!!npmrc)
  const values: Record<string, string> = {
    __NAME__: name,
    __PASCAL__: pascal,
    __CAMEL__: pascal.charAt(0).toLowerCase() + pascal.slice(1),
    __TITLE__: capitalised(words(name).join(' ')),
    __SHADE__: `^${SHADE_VERSION}`,
    __SDK__: sdk.dependency,
    __SDKNOTE__: sdk.note
  }
  const fill = (text: string) => text.replace(/__(NAME|PASCAL|CAMEL|TITLE|SHADE|SDK|SDKNOTE)__/g, match => values[match]!)
  const written: string[] = []
  for (const [path, content] of Object.entries(FILES)) {
    const target = join(dir, fill(path))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, fill(content))
    written.push(fill(path))
  }
  if (npmrc) {
    writeFileSync(join(dir, '.npmrc'), npmrc)
    written.push('.npmrc')
  }
  return written
}
