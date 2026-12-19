import { themeProperties, type Appearance, type Theme } from '@shadestack/core/schema'

/** Set when a member picks light, dark or system in the account menu: their choice then beats the theme's `mode`. Per member, as a browser may be shared. */
export const colourModeChosenKey = (memberId: string) => `shade:colour-mode-chosen:${memberId}`

/**
 * The admin's theme in use (decision 0012 point 12): loaded once per session, put on the page as variables and data
 * attributes without a rebuild. Light or dark: the account menu's choice wins (`colourModeChosenKey`); until
 * they have made one, the theme's `mode` sets it.
 */
export function useAppearance() {
  const appearance = useState<Appearance | null>('appearance', () => null)
  /** Whose theme `appearance` is: another member signing in in the same tab (session ended) gets their own. */
  const forMember = useState<string | null>('appearance:member', () => null)
  /** A theme being tried on the Appearance screen, not saved: it shows over the saved one until `revert` or a save. */
  const draft = useState<Theme | null>('appearance:draft', () => null)
  const { teamMember } = useSession()
  const colorMode = useColorMode()

  // With nothing chosen (the Sheet preset in use) no variable is set: the brand's own tokens stay as they are.
  const properties = computed(() => {
    if (!appearance.value) return null
    const { variables, attributes } = themeProperties(draft.value ?? appearance.value.theme, colorMode.value === 'dark' ? 'dark' : 'light')
    return { variables: !draft.value && appearance.value.source === 'preset' ? {} : variables, attributes }
  })

  /** Sets light or dark: the member's own choice from the account menu when they made one, else the theme's `mode`. */
  function applyMode(mode: Theme['mode']) {
    try {
      // The colour mode's own storage is per browser: apply this member's choice, not the last one made here.
      const chosen = teamMember.value ? localStorage.getItem(colourModeChosenKey(teamMember.value.id)) : null
      colorMode.preference = chosen === 'system' || chosen === 'light' || chosen === 'dark' ? chosen : mode
    } catch {
      // Storage is blocked: the theme's mode applies.
      colorMode.preference = mode
    }
  }

  /** Takes an answer of the appearance routes (a save answers the theme now in use) and applies its mode. */
  function use(next: Appearance) {
    appearance.value = next
    forMember.value = teamMember.value?.id ?? null
    draft.value = null
    applyMode(next.theme.mode)
  }

  /** Shows a theme without saving it (the Appearance screen's fields). */
  function preview(theme: Theme) {
    draft.value = theme
    applyMode(theme.mode)
  }

  /** Drops what was being tried: the saved theme shows again. */
  function revert() {
    if (!draft.value) return
    draft.value = null
    if (appearance.value) applyMode(appearance.value.theme.mode)
  }

  async function load() {
    if (appearance.value && forMember.value === (teamMember.value?.id ?? null)) return
    use(await $fetch<Appearance>('/api/me/appearance'))
  }

  return { appearance, properties, load, use, preview, revert }
}
