<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

defineProps<{
  collapsed?: boolean
}>()

const colorMode = useColorMode()
const { teamMember, logout } = useSession()
const { t, locale, locales, setLocale } = useI18n()
/** The keyboard shortcuts dialog, opened here too so it is found without knowing `?` (the layout shows it). */
const shortcutsOpen = useState('keyboard-shortcuts', () => false)

/** One choice of the appearance: the system's setting (the default), light or dark, kept per browser. */
const appearance = (preference: 'system' | 'light' | 'dark', icon: string): DropdownMenuItem => ({
  label: t(`app.teamMemberMenu.${preference}`),
  icon,
  type: 'checkbox',
  checked: colorMode.preference === preference,
  onSelect(e: Event) {
    e.preventDefault()
    colorMode.preference = preference
    // Their choice beats the theme's mode from now on (useAppearance).
    try {
      if (teamMember.value) localStorage.setItem(colourModeChosenKey(teamMember.value.id), preference)
    } catch {
      // Storage is blocked: the theme's mode applies.
    }
  }
})

const items = computed<DropdownMenuItem[][]>(() => ([[{
  type: 'label',
  label: teamMember.value?.name ?? '',
  description: teamMember.value?.email
}], [{
  label: t('app.teamMemberMenu.account'),
  icon: 'i-lucide-circle-user',
  to: '/profile'
}, {
  label: t('app.teamMemberMenu.appearance'),
  icon: 'i-lucide-sun-moon',
  children: [
    appearance('system', 'i-lucide-monitor'),
    appearance('light', 'i-lucide-sun'),
    appearance('dark', 'i-lucide-moon')
  ]
}, {
  label: t('app.teamMemberMenu.appearanceSettings'),
  icon: 'i-lucide-palette',
  to: '/appearance'
}, {
  label: t('app.teamMemberMenu.language'),
  icon: 'i-lucide-languages',
  children: locales.value.map(option => ({
    label: option.name ?? option.code,
    type: 'checkbox' as const,
    checked: locale.value === option.code,
    onSelect: () => setLocale(option.code)
  }))
}, {
  label: t('app.teamMemberMenu.shortcuts'),
  icon: 'i-lucide-keyboard',
  onSelect: () => {
    shortcutsOpen.value = true
  }
}, {
  label: t('app.teamMemberMenu.about'),
  icon: 'i-lucide-info',
  to: '/about'
}], [{
  label: t('app.teamMemberMenu.logout'),
  icon: 'i-lucide-log-out',
  onSelect: () => logout()
}]]))
</script>

<template>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'center', collisionPadding: 12 }"
    :ui="{ content: collapsed ? 'w-48' : 'w-(--reka-dropdown-menu-trigger-width)', item: 'max-sm:min-h-11' }"
  >
    <!-- In the rail the button is only an icon: its tooltip names whose menu it is. -->
    <UTooltip :text="teamMember?.name" :disabled="!collapsed" :content="{ side: 'right' }">
      <UButton
        v-bind="{
          label: collapsed ? undefined : teamMember?.name,
          trailingIcon: collapsed ? undefined : 'i-lucide-chevrons-up-down',
          // Collapsed, the button is only an icon: its name says whose menu it is.
          ariaLabel: collapsed ? teamMember?.name : undefined
        }"
        icon="i-lucide-circle-user"
        color="neutral"
        variant="ghost"
        block
        :square="collapsed"
        class="data-[state=open]:bg-elevated max-sm:min-h-11 lg:hover:bg-(--shade-tint) lg:data-[state=open]:bg-(--shade-pill)"
        :ui="{
          trailingIcon: 'text-dimmed'
        }"
      />
    </UTooltip>
  </UDropdownMenu>
</template>
