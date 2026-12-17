import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import { registerSearchText, unregisterSearchTexts, type SearchText } from './search-text.ts'

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /**
     * The text of json fields in search (decision 0008 point 12), by the name of one of the module's `fieldChecks`: `(value,
     * { language }) => string`, the words of the field's value in that language. It runs in a worker thread with a time
     * and a memory budget, so it gets plain data and no context. Without one a json field is not searched. Trusted
     * modules only.
     */
    searchText?: Record<string, SearchText>
  }
}

let registered: string[] = []

registerManifestPart({
  key: 'searchText',
  validate: (plugin, problems) => {
    const texts = plugin.searchText
    if (texts === undefined) return
    if (!texts || typeof texts !== 'object' || Array.isArray(texts)) {
      problems.push('searchText must be { <field check name>: (value, { language }) => string }')
      return
    }
    for (const [name, text] of Object.entries(texts)) {
      if (typeof text !== 'function') problems.push(`searchText "${name}" must be a function (value, { language }) => string`)
      else if (!Object.hasOwn(plugin.fieldChecks ?? {}, name)) problems.push(`searchText "${name}" is not one of the module's fieldChecks`)
    }
  },
  reset: () => {
    unregisterSearchTexts(registered)
    registered = []
  },
  register: (plugin) => {
    for (const name of Object.keys(plugin.searchText ?? {})) {
      registerSearchText(plugin.name, name)
      registered.push(`${plugin.name}:${name}`)
    }
  }
})
