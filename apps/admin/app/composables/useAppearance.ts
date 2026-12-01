import { themeProperties, type Appearance } from '@shadestack/core/schema'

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
  const { teamMember } = useSession()
  const colorMode = useColorMode()

  // With nothing chosen (the Sheet preset in use) no variable is set: the brand's own tokens stay as they are.
  const properties = computed(() => {
    if (!appearance.value) return null
    const { variables, attributes } = themeProperties(appearance.value.theme, colorMode.value === 'dark' ? 'dark' : 'light')
    return { variables: appearance.value.source === 'preset' ? {} : variables, attributes }
  })

  /** Takes an answer of the appearance routes (a save answers the theme now in use) and applies its mode. */
  function use(next: Appearance) {
    appearance.value = next
    forMember.value = teamMember.value?.id ?? null
    try {
      // The colour mode's own storage is per browser: apply this member's choice, not the last one made here.
      const chosen = teamMember.value ? localStorage.getItem(colourModeChosenKey(teamMember.value.id)) : null
      colorMode.preference = chosen === 'system' || chosen === 'light' || chosen === 'dark' ? chosen : next.theme.mode
    } catch {
      // Storage is blocked: the theme's mode applies.
      colorMode.preference = next.theme.mode
    }
  }

  async function load() {
    if (appearance.value && forMember.value === (teamMember.value?.id ?? null)) return
    use(await $fetch<Appearance>('/api/me/appearance'))
  }

  return { appearance, properties, load, use }
}
