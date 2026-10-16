/*
 * Plugins' own translations of their English texts (known issue 3.3): of their definitions' texts (`labels`) and of
 * the error messages their server code sends (`errors`), per language. A plugin keeps them next to its admin texts
 * (`labels.nl.json`, `errors.nl.json`); built-in and development plugins' are added at start
 * (plugins/plugin-permissions.ts), installed packages' once they are read (usePluginPackages). useLabel and
 * serverMessage look here after the admin's own files.
 */
type Kind = 'labels' | 'errors'

const texts: Record<Kind, Record<string, Record<string, string>>> = { labels: {}, errors: {} }

/** Adds a plugin's translations: language → English → translation. */
export function addPluginTexts(kind: Kind, byLanguage: Record<string, Record<string, string>>): void {
  for (const [locale, entries] of Object.entries(byLanguage)) texts[kind][locale] = { ...texts[kind][locale], ...entries }
}

/** A plugin's translation of `text` into `locale`, or undefined. */
export function pluginText(kind: Kind, locale: string, text: string): string | undefined {
  return texts[kind][locale]?.[text]
}
