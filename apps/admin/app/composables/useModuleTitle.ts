import { actionWords } from './useActionLabel.ts'

/** Where `moduleTitle` finds its words: the admin's texts, modules' included. */
export interface ModuleTitleTexts {
  has: (key: string) => boolean
  text: (key: string) => string
}

/**
 * A module's title as the admin shows it: its own text `<camelName>.plugin.title`, else its name in words
 * ("error-forwarding" → "Error forwarding"), never the bare package name.
 */
export function moduleTitle(name: string, texts: ModuleTitleTexts): string {
  const key = `${name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.title`
  return texts.has(key) ? texts.text(key) : actionWords(name)
}

/** `moduleTitle` in the admin's language. */
export function useModuleTitle(): (name: string) => string {
  const { t, te } = useI18n()
  return name => moduleTitle(name, { has: te, text: t })
}
