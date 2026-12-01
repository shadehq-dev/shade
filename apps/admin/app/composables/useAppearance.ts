import { themeProperties, type Appearance } from '@shadestack/core/schema'

/** Set when the member picks light, dark or system in the account menu: their choice then beats the theme's `mode`. */
export const COLOUR_MODE_CHOSEN_KEY = 'shade:colour-mode-chosen'

/**
 * The admin's theme in use (decision 0012 point 12): loaded once per session, put on the page as variables and data
 * attributes without a rebuild. Light or dark: the account menu's choice wins (`COLOUR_MODE_CHOSEN_KEY`); until
 * they have made one, the theme's `mode` sets it.
 */
export function useAppearance() {
  const appearance = useState<Appearance | null>('appearance', () => null)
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
    try {
      if (!localStorage.getItem(COLOUR_MODE_CHOSEN_KEY)) colorMode.preference = next.theme.mode
    } catch {
      // Storage is blocked: the theme's mode applies.
      colorMode.preference = next.theme.mode
    }
  }

  async function load() {
    if (appearance.value) return
    use(await $fetch<Appearance>('/api/me/appearance'))
  }

  return { appearance, properties, load, use }
}
