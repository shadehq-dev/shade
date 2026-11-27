<script setup lang="ts">
// The settings home: every settings screen this team member may open as a card, in the settings menu's groups, with a
// filter. The Settings link in the sidebar's foot leads here.
const { t } = useI18n()
useSeoMeta({ title: () => t('app.nav.allSettings') })

const nav = inject(ADMIN_NAV)
const query = ref('')

/** The groups with the cards whose name (or whose group's name) holds the filter's words, empty groups left out. */
const groups = computed(() => {
  const words = query.value.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const matches = (text: string) => words.every(word => text.toLocaleLowerCase().includes(word))
  return (nav?.value.settingsGroups ?? []).map((group) => {
    const title = t(`app.nav.groups.${group.group}`)
    return { id: group.group, title, cards: matches(title) ? group.cards : group.cards.filter(card => matches(String(card.label ?? ''))) }
  }).filter(group => group.cards.length > 0)
})
/** Whether this team member may open any settings screen at all. */
const anySettings = computed(() => (nav?.value.settingsGroups.length ?? 0) > 0)
/** What the status line says: nothing to open, nothing matching what was typed, or nothing (cards are shown). */
const message = computed(() => {
  if (!anySettings.value) return t('app.settingsHome.none')
  return query.value.trim() && !groups.value.length ? t('app.settingsHome.nothing') : ''
})
</script>

<template>
  <UDashboardPanel id="settings-home">
    <template #header>
      <UDashboardNavbar :title="t('app.nav.allSettings')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex flex-col gap-6" data-testid="settings-home">
        <UInput
          v-if="anySettings"
          v-model="query"
          type="search"
          icon="i-lucide-search"
          :placeholder="t('app.settingsHome.filter')"
          :aria-label="t('app.settingsHome.filter')"
          class="w-full sm:max-w-sm"
        />
        <section v-for="group in groups" :key="group.id" :aria-labelledby="`settings-group-${group.id}`">
          <h2 :id="`settings-group-${group.id}`" class="mb-3 text-sm font-semibold text-highlighted">
            {{ group.title }}
          </h2>
          <ul class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <li v-for="card in group.cards" :key="String(card.to)">
              <NuxtLink
                :to="card.to"
                class="flex min-h-11 items-center gap-3 rounded-lg border border-default p-3 text-default hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
              >
                <UIcon
                  v-if="typeof card.icon === 'string'"
                  :name="card.icon"
                  class="size-5 shrink-0 text-muted"
                  aria-hidden="true"
                />
                <span>{{ card.label }}</span>
              </NuxtLink>
            </li>
          </ul>
        </section>
        <!-- Always there, so a screen reader announces the change of its text. -->
        <p role="status" class="text-muted">
          {{ message }}
        </p>
      </div>
    </template>
  </UDashboardPanel>
</template>
