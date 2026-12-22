import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { validateModule } from '../../kernel/modules/loader.ts'
import { SHADE_VERSION } from '../../kernel/version.ts'

/*
 * A new module repository (decision 0011; roadmap 15.1): `shade-module init <name>` writes a module that
 * loads in development mode, passes validation and packages as it is. It shows the parts a module has: a permission,
 * a public route and a signed-in one, a service starting with its permission check, a dash page with texts in
 * English and Dutch, and a test. Placeholders in the files below: __NAME__ (kebab-case), __CAMEL__, __PASCAL__,
 * __TITLE__ and __SHADE__ (the SHADE range). The SDK is the published one from npm, in the SHADE range (decision 0005);
 * a module developed inside the SHADE workspace switches it to the workspace's own (`workspace:^`).
 */

const FILES: Record<string, string> = {
  'package.json': `{
  "name": "shade-module-__NAME__",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "description": "__TITLE__: a SHADE plugin.",
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc --noEmit",
    "package": "shade-module build --out dist"
  },
  "dependencies": {
    "@shadestack/module-sdk": "__SHADE__"
  },
  "devDependencies": {
    "typescript": "^7.0.2",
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
    "verbatimModuleSyntax": true,
    "allowImportingTsExtensions": true,
    "erasableSyntaxOnly": true,
    "types": ["node"]
  },
  "include": ["**/*.ts"],
  "exclude": ["node_modules", "dist"]
}
`,
  'README.md': `# __TITLE__

A SHADE plugin (\`__NAME__\`). It uses SHADE only through \`@shadestack/module-sdk\`, and works with SHADE __SHADE__.

## The SDK
This repository depends on \`@shadestack/module-sdk\` __SHADE__ from npm. Inside \`shade-workspace\`, depend on
the workspace's own instead (\`"workspace:^"\`), so it follows SHADE as you change it. Its names are a promise
(decision 0012): its \`CHANGELOG.md\` says what each SHADE version added, deprecated or removed.

## Working on it
In the SHADE workspace (\`shade-workspace\`, with this repository under \`modules/\`), list its folder in SHADE's
\`.env\` and start SHADE:

\`\`\`
SHADE_DEV_MODULES=../modules/__NAME__
pnpm dev
\`\`\`

SHADE loads it as if it were installed: its routes, permissions, dash page and texts. Switch it on under
*Modules* in the dash. Its dash page is at \`/modules/__NAME__/__NAME__\`.

\`\`\`
pnpm test        # its tests
pnpm typecheck
\`\`\`

## Releasing it
\`\`\`
pnpm package                                           # dist/__NAME__-<version>.shade-module/
pnpm exec shade-module sign dist/__NAME__-<version>.shade-module --name <key name> --key <private key file>
pnpm exec shade-module transport dist/__NAME__-<version>.shade-module # the .json file the dash uploads
\`\`\`

An instance installs the signed package when it trusts the key (\`SHADE_TRUSTED_MODULE_KEYS\`). Keep the private key
out of this repository; in CI it is the secret \`SHADE_MODULE_SIGNING_KEY\`. Raise \`version\` in \`module.ts\` and
\`package.json\` for every release, and \`shade\` when it needs a newer SHADE.

See *Writing a plugin* in the SHADE docs for everything a manifest can declare.
`,
  'module.ts': `import { defineModule } from '@shadestack/module-sdk/server'
import { ACTIONS } from './shared/schema.ts'
import { routes } from './server/routes.ts'

export * from './shared/schema'

/** __TITLE__. */
export default defineModule({
  name: '__NAME__',
  version: '0.1.0',
  shade: '__SHADE__',
  description: '__TITLE__.',

  // What it may do (decision 0011): its routes are the http capability. shade-module build refuses a manifest whose
  // parts need one it does not declare; \`shade-module capabilities\` prints what it needs.
  capabilities: { http: {} },

  settings: {
    fields: [
      { kind: 'text', name: 'greeting', label: '__CAMEL__.settings.greeting', help: '__CAMEL__.settings.greetingHelp', maxLength: 120 }
    ]
  },

  server: { routes },

  dash: {
    locales: 'dash/locales',
    pages: [
      { path: '/modules/__NAME__/__NAME__', name: '__NAME__', file: 'dash/__PASCAL__Page.vue' }
    ],
    sidebar: [
      { label: '__CAMEL__.sidebar', icon: 'i-lucide-puzzle', to: '/modules/__NAME__/__NAME__', requires: '__NAME__.read' }
    ]
  },

  permissions: {
    actions: ACTIONS,
    grants: { editor: ['__NAME__.read'] }
  }
})
`,
  'module.test.ts': `import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkModuleTexts, validateModule } from '@shadestack/module-sdk/testing'
import plugin from './module.ts'
import { greetingOf } from './server/service.ts'

describe('__NAME__', () => {
  it('is a valid plugin', () => {
    expect(() => validateModule(plugin)).not.toThrow()
  })

  it('has its texts in English and Dutch', () => {
    expect(checkModuleTexts(plugin, fileURLToPath(new URL('.', import.meta.url)))).toEqual([])
  })

  it('greets with the greeting from its settings, or a default', () => {
    expect(greetingOf({ greeting: 'Goedemorgen' })).toBe('Goedemorgen')
    expect(greetingOf({})).toBe('Hello')
  })
})
`,
  'shared/schema.ts': `/**
 * The module's permission names, each with its classes: what may never hold it (\`admin\`, \`in-person\`, \`reauth\`,
 * \`never-module\`, \`never-ai\`; none here). The loader registers them (manifest \`permissions\`).
 */
export const ACTIONS = { '__NAME__.read': [] } as const

declare module '@shadestack/module-sdk/shared' {
  interface ActionRegistry {
    '__NAME__.read': true
  }
}
`,
  'server/routes.ts': `import type { ModuleRoute } from '@shadestack/module-sdk/server'
import { greeting, status } from './service.ts'

/**
 * Thin: parse, call the service, return. \`public\` routes are served at /api/v1/account/__NAME__/*, the others at
 * /api/packages/__NAME__/* for signed-in editors.
 */
export const routes: ModuleRoute[] = [
  { method: 'GET', path: '/hello', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: ctx => greeting(ctx) },
  { method: 'GET', path: '/status', handler: ctx => status(ctx) }
]
`,
  'server/service.ts': `import { assertCan, getModuleSettings, type ServiceContext } from '@shadestack/module-sdk/server'

/** The greeting from the module's settings, or a default. */
export function greetingOf(settings: Record<string, unknown>): string {
  return typeof settings.greeting === 'string' && settings.greeting.trim() ? settings.greeting.trim() : 'Hello'
}

/** **Public**: the greeting visitors see. */
export async function greeting(ctx: ServiceContext): Promise<{ greeting: string }> {
  return { greeting: greetingOf(await getModuleSettings(ctx, '__NAME__')) }
}

/** What the dash page shows. Permission \`__NAME__.read\`, the first line of every service that isn't public. */
export async function status(ctx: ServiceContext): Promise<{ greeting: string, checkedAt: string }> {
  assertCan(ctx.actor, '__NAME__.read')
  return { greeting: greetingOf(await getModuleSettings(ctx, '__NAME__')), checkedAt: new Date().toISOString() }
}
`,
  'dash/__PASCAL__Page.vue': `<script setup lang="ts">
// Nuxt UI components and the dash's composables are auto-imported, as in SHADE's own dash screens.
const { t } = useI18n()
useSeoMeta({ title: () => t('__CAMEL__.title') })

const { data } = await useFetch<{ greeting: string, checkedAt: string }>('/api/packages/__NAME__/status')
</script>

<template>
  <UDashboardPanel id="__NAME__">
    <template #header>
      <DashTopBar :title="t('__CAMEL__.title')" />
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
  'dash/locales/en.json': `{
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
  'dash/locales/nl.json': `{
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
 * Writes a new module repository for `name` into `dir` (which must not exist yet); returns the files written.
 * Refuses a name a module may not have (validateModule's rules: kebab-case, not one of core's).
 */
export function createModuleRepository(name: string, dir: string): string[] {
  validateModule({ name, version: '0.1.0', description: name })
  if (existsSync(dir)) throw new Error(`${dir} already exists`)
  const pascal = words(name).map(capitalised).join('')
  const values: Record<string, string> = {
    __NAME__: name,
    __PASCAL__: pascal,
    __CAMEL__: pascal.charAt(0).toLowerCase() + pascal.slice(1),
    __TITLE__: capitalised(words(name).join(' ')),
    __SHADE__: `^${SHADE_VERSION}`
  }
  const fill = (text: string) => text.replace(/__(NAME|PASCAL|CAMEL|TITLE|SHADE)__/g, match => values[match]!)
  const written: string[] = []
  for (const [path, content] of Object.entries(FILES)) {
    const target = join(dir, fill(path))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, fill(content))
    written.push(fill(path))
  }
  return written
}
