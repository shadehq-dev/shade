<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

defineProps<{
  collapsed?: boolean
}>()

const colorMode = useColorMode()
const { teamMember, logout } = useSession()
const { t, locale, locales, setLocale } = useI18n()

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
  children: [{
    label: t('app.teamMemberMenu.light'),
    icon: 'i-lucide-sun',
    type: 'checkbox',
    checked: colorMode.value === 'light',
    onSelect(e: Event) {
      e.preventDefault()

      colorMode.preference = 'light'
    }
  }, {
    label: t('app.teamMemberMenu.dark'),
    icon: 'i-lucide-moon',
    type: 'checkbox',
    checked: colorMode.value === 'dark',
    onUpdateChecked(checked: boolean) {
      if (checked) {
        colorMode.preference = 'dark'
      }
    },
    onSelect(e: Event) {
      e.preventDefault()
    }
  }]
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
    :ui="{ content: collapsed ? 'w-48' : 'w-(--reka-dropdown-menu-trigger-width)' }"
  >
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
      class="data-[state=open]:bg-elevated"
      :ui="{
        trailingIcon: 'text-dimmed'
      }"
    />
  </UDropdownMenu>
</template>
