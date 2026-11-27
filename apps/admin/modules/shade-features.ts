import type {} from '@nuxtjs/i18n'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { addComponentsDir, addImportsDir, addTemplate, addTypeTemplate, defineNuxtModule, extendPages } from 'nuxt/kit'
import type { NuxtPage } from 'nuxt/schema'

/**
 * Mounts the admin part of every core feature (`shade/features/<name>/admin/`, and the business layer's
 * `shade/business/<name>/admin/`, decision 0002), the way the app's own `app/`
 * folder is mounted (decision 0003):
 * - `pages/`       routes, with Nuxt's file naming (`[id].vue` → `:id`, `index.vue` → the folder's path),
 * - `components/`  auto-imported by file name (no folder prefix),
 * - `composables/` and `utils/` auto-imported,
 * - `locales/`     the feature's admin texts (`en.json`, `nl.json`), keys prefixed with the feature name,
 * - `nav.ts`       its sidebar entries (`AdminNavEntry`), gathered in `#build/shade-feature-nav.mjs` for the layout,
 * - `inbox.ts`     its sources of the Inbox (`AdminInboxSource`), gathered in `#build/shade-feature-inbox.mjs`,
 * - `entry-editor.ts` its parts of the entry editor (`EntryEditorPart`), gathered in `#build/shade-entry-editor.mjs`.
 * Field types' editor components (`shade/fields/<kind>/admin/`) are auto-imported the same way.
 * Plugins' admin parts are mounted by modules/shade-plugins.ts.
 */
export default defineNuxtModule({
  meta: { name: 'shade-features' },
  setup(_options, nuxt) {
    const adminDirs = ['features', 'business'].flatMap((folder) => {
      const partsDir = resolve(nuxt.options.rootDir, '../../shade', folder)
      return readdirSync(partsDir).map(name => join(partsDir, name, 'admin'))
    }).filter(dir => existsSync(dir))
    // Field types keep their editor component in fields/<kind>/admin (decision 0003).
    const fieldsDir = resolve(nuxt.options.rootDir, '../../shade/fields')
    const fieldAdminDirs = readdirSync(fieldsDir)
      .map(name => join(fieldsDir, name, 'admin'))
      .filter(dir => existsSync(dir))
    // Global, because FieldRenderer resolves them by the name each field type gives (`component`).
    for (const dir of fieldAdminDirs) addComponentsDir({ path: dir, pathPrefix: false, global: true })

    const pages: NuxtPage[] = []
    // The feature (folder) an admin directory belongs to: its sidebar entries and pages are hidden while it is switched off.
    const featureOf = (dir: string) => basename(dirname(dir))
    const localeDirs = adminDirs.map(dir => join(dir, 'locales')).filter(dir => existsSync(dir))
    for (const dir of adminDirs) {
      if (existsSync(join(dir, 'components'))) addComponentsDir({ path: join(dir, 'components'), pathPrefix: false })
      for (const sub of ['composables', 'utils']) {
        if (existsSync(join(dir, sub))) addImportsDir(join(dir, sub))
      }
      // A page carries its feature too: not found while the feature is off (middleware/auth.global.ts).
      if (existsSync(join(dir, 'pages'))) pages.push(...scanPages(join(dir, 'pages')).map(page => ({ ...page, meta: { ...page.meta, feature: featureOf(dir) } })))
    }
    // Every feature's sidebar entries, in one list.
    const navFiles = adminDirs.map(dir => join(dir, 'nav.ts')).filter(file => existsSync(file))
    addTemplate({
      filename: 'shade-feature-nav.mjs',
      getContents: () => [
        ...navFiles.map((file, index) => `import nav${index} from ${JSON.stringify(file.replaceAll('\\', '/'))}`),
        `export const nav = [${navFiles.map((file, index) => `...nav${index}.map(entry => ({ ...entry, feature: ${JSON.stringify(featureOf(dirname(file)))} }))`).join(', ')}]`,
        ''
      ].join('\n')
    })
    addTypeTemplate({
      filename: 'types/shade-feature-nav.d.ts',
      getContents: () => [
        'declare module \'#build/shade-feature-nav.mjs\' {',
        '  export const nav: import(\'~/utils/admin-nav\').AdminNavEntry[]',
        '}',
        ''
      ].join('\n')
    })
    // Every feature's sources of the Inbox, in one list.
    const inboxFiles = adminDirs.map(dir => join(dir, 'inbox.ts')).filter(file => existsSync(file))
    addTemplate({
      filename: 'shade-feature-inbox.mjs',
      getContents: () => [
        ...inboxFiles.map((file, index) => `import inbox${index} from ${JSON.stringify(file.replaceAll('\\', '/'))}`),
        `export const inbox = [${inboxFiles.map((file, index) => `...inbox${index}.map(source => ({ ...source, feature: ${JSON.stringify(featureOf(dirname(file)))} }))`).join(', ')}]`,
        ''
      ].join('\n')
    })
    addTypeTemplate({
      filename: 'types/shade-feature-inbox.d.ts',
      getContents: () => [
        'declare module \'#build/shade-feature-inbox.mjs\' {',
        '  export const inbox: import(\'~/utils/admin-nav\').AdminInboxSource[]',
        '}',
        ''
      ].join('\n')
    })
    // Every feature's parts of the entry editor, in one list: the editor shows them without importing the features.
    const editorFiles = adminDirs.map(dir => join(dir, 'entry-editor.ts')).filter(file => existsSync(file))
    addTemplate({
      filename: 'shade-entry-editor.mjs',
      getContents: () => [
        ...editorFiles.map((file, index) => `import parts${index} from ${JSON.stringify(file.replaceAll('\\', '/'))}`),
        `export const entryEditorParts = [${editorFiles.map((file, index) => `...parts${index}.map(part => ({ ...part, feature: ${JSON.stringify(featureOf(dirname(file)))} }))`).join(', ')}]`,
        ''
      ].join('\n')
    })
    addTypeTemplate({
      filename: 'types/shade-entry-editor.d.ts',
      getContents: () => [
        'declare module \'#build/shade-entry-editor.mjs\' {',
        '  export const entryEditorParts: import(\'~/utils/entry-editor-parts\').EntryEditorPart[]',
        '}',
        ''
      ].join('\n')
    })
    // @nuxtjs/i18n collects these when every module is set up (`modules:done`).
    nuxt.hook('i18n:registerModule', (register) => {
      for (const langDir of localeDirs) register({ langDir, locales: ADMIN_LOCALES.map(code => ({ code, file: `${code}.json` })) })
    })

    extendPages((existing) => {
      for (const page of pages) {
        if (existing.some(other => other.path === page.path)) throw new Error(`[shade-features] two pages claim ${page.path}`)
        existing.push(page)
      }
    })

    // Typecheck feature admin parts together with the app (`nuxt typecheck`).
    nuxt.hook('prepare:types', ({ tsConfig }) => {
      tsConfig.include ??= []
      for (const dir of [...adminDirs, ...fieldAdminDirs]) tsConfig.include.push(join(relative(nuxt.options.buildDir, dir), '**/*'))
    })
  }
})

/** Admin languages (decision 0017). Every locales folder has one file per language. */
export const ADMIN_LOCALES = ['en', 'nl'] as const

/** Nuxt's file-to-route naming for one folder: `collections/[slug]/[id].vue` → `/collections/:slug()/:id()`. */
export function scanPages(root: string): NuxtPage[] {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (entry.endsWith('.vue')) files.push(path)
    }
  }
  walk(root)
  return files.sort().map((file) => {
    const segments = relative(root, file).replace(/\.vue$/, '').split(/[\\/]/)
    if (segments.at(-1) === 'index') segments.pop()
    const path = '/' + segments.map(segment => segment
      .replace(/^\[\.\.\.(\w+)\]$/, ':$1(.*)*')
      .replace(/^\[(\w+)\]$/, ':$1()')).join('/')
    const name = segments.map(segment => segment.replace(/^\[(?:\.\.\.)?(\w+)\]$/, '$1')).join('-') || 'index'
    return { path, name, file }
  })
}
