import { actionWords } from './useActionLabel.ts'

/** Where `pluginTitle` finds its words: the admin's texts, plugins' included. */
export interface PluginTitleTexts {
  has: (key: string) => boolean
  text: (key: string) => string
}

/**
 * A plugin's title as the admin shows it: its own text `<camelName>.plugin.title`, else its name in words
 * ("error-forwarding" → "Error forwarding"), never the bare package name.
 */
export function pluginTitle(name: string, texts: PluginTitleTexts): string {
  const key = `${name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())}.plugin.title`
  return texts.has(key) ? texts.text(key) : actionWords(name)
}

/** `pluginTitle` in the admin's language. */
export function usePluginTitle(): (name: string) => string {
  const { t, te } = useI18n()
  return name => pluginTitle(name, { has: te, text: t })
}
