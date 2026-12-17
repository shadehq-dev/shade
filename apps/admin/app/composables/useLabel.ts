/**
 * Every feature's Dutch for the texts of its definitions (review API 9): `admin/locales/labels.nl.json` beside its admin
 * texts, as a module keeps its own `labels.nl.json`.
 */
const DUTCH: Record<string, string> = Object.fromEntries(Object.values(import.meta.glob<Record<string, string>>(
  ['../../../../shade/features/*/admin/locales/labels.nl.json', '../../../../shade/modules/business/*/admin/locales/labels.nl.json'], { eager: true, import: 'default' })).flatMap(texts => Object.entries(texts)))

/**
 * Shows a text from a content definition (a collection or field label, help, choice or variant) in the admin's
 * language (known issue 3.3). Definitions are written in English; a translation key (`commerce.settings.…`) goes
 * through i18n, and plain English text is looked up in the features' `labels.nl.json` on a Dutch admin, then in the
 * modules' own translations (utils/module-texts.ts). Unknown texts stay as they are. Uses the app's i18n instance, so it
 * also works inside computed values outside a component's setup, and follows a language switch there.
 */
export function useLabel() {
  const i18n = useNuxtApp().$i18n
  return (text: string | null | undefined): string => {
    if (!text) return ''
    if (i18n.te(text)) return i18n.t(text)
    return (i18n.locale.value === 'nl' ? DUTCH[text] : undefined) ?? moduleText('labels', i18n.locale.value, text) ?? text
  }
}

/** `Array.isArray` that keeps a typed list's item type (it makes a readonly one `any[]`). */
const isList: (value: unknown) => value is readonly unknown[] = Array.isArray

/** A field descriptor with its shown texts (label, help, choices, add button, placeholder) in the admin's language. */
export function useLabelledField() {
  const label = useLabel()
  return <F extends { label: string }>(field: F): F => {
    const source = field as F & { help?: string, addLabel?: string, placeholder?: string, options?: readonly { label: string, value: string }[] }
    return {
      ...field,
      label: label(field.label),
      ...(source.help ? { help: label(source.help) } : {}),
      ...(source.addLabel ? { addLabel: label(source.addLabel) } : {}),
      ...(source.placeholder ? { placeholder: label(source.placeholder) } : {}),
      ...(isList(source.options) ? { options: source.options.map(option => ({ ...option, label: label(option.label) })) } : {})
    }
  }
}
