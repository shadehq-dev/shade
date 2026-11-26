import type { LanguageCode, Languages } from '../../shared/settings.ts'

/**
 * The site's content languages (decision 0008), for language switches and labels. Loaded once from
 * `GET /api/languages` and shared; `reload()` after settings change them. Names come from the browser
 * (`Intl.DisplayNames`), in the admin's own language.
 */
export function useLanguages() {
  const languages = useState<Languages | null>('content-languages', () => null)
  const { locale } = useI18n()

  async function load(force = false): Promise<Languages> {
    if (!languages.value || force) languages.value = await $fetch<Languages>('/api/languages')
    return languages.value
  }

  /** "Nederlands", "Engels (Verenigd Koninkrijk)"… in the admin language; the code when the browser has no name. */
  function nameOf(code: LanguageCode): string {
    try {
      return new Intl.DisplayNames([locale.value], { type: 'language' }).of(code) ?? code
    } catch {
      return code
    }
  }

  /** Every code, the default first. */
  const codes = computed(() => languages.value ? [languages.value.default, ...languages.value.others.map(other => other.code)] : [])

  return { languages, codes, load, reload: () => load(true), nameOf }
}
