/*
 * Modules' own translations of their English texts (known issue 3.3): of their definitions' texts (`labels`) and of
 * the error messages their server code sends (`errors`), per language. A module keeps them next to its admin texts
 * (`labels.nl.json`, `errors.nl.json`); built-in and development modules' are added at start
 * (plugins/module-permissions.ts), server packages' once they are read (useModulePackages). useLabel and
 * serverMessage look here after the admin's own files.
 */
type Kind = 'labels' | 'errors'

const texts: Record<Kind, Record<string, Record<string, string>>> = { labels: {}, errors: {} }

/** Adds a module's translations: language → English → translation. */
export function addModuleTexts(kind: Kind, byLanguage: Record<string, Record<string, string>>): void {
  for (const [locale, entries] of Object.entries(byLanguage)) texts[kind][locale] = { ...texts[kind][locale], ...entries }
}

/** A module's translation of `text` into `locale`, or undefined. */
export function moduleText(kind: Kind, locale: string, text: string): string | undefined {
  return texts[kind][locale]?.[text]
}
