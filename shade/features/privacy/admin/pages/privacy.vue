<script setup lang="ts">
import type { ErasedPersonalData, PersonalData } from '../../shared/privacy'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'settings.update' })

/**
 * Personal data of one person (decision 0018): look up an email address, see what SHADE and its plugins keep, hand
 * it over as a JSON file, and delete what may be deleted when the person asks. Admins only.
 */
const { t, te } = useI18n()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('privacy.title') })

const email = ref('')
const found = ref<PersonalData | null>(null)
const searching = ref(false)
const erasing = ref(false)
const label = (key: string) => (te(key) ? t(key) : key)

async function search() {
  if (!email.value.trim()) return
  searching.value = true
  try {
    found.value = await $fetch<PersonalData>('/api/privacy/find', { method: 'POST', body: { email: email.value } })
  } catch (error) {
    toast.add({ title: t('privacy.searchFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    searching.value = false
  }
}

/** The person's data as a file, in the browser: it never passes through another URL. */
function download() {
  if (!found.value) return
  const file = new Blob([JSON.stringify(found.value, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = `personal-data-${found.value.email.replace(/[^a-z0-9.@-]/gi, '_')}.json`
  link.click()
  URL.revokeObjectURL(link.href)
}

async function erase() {
  if (!found.value) return
  const ok = await confirm({
    title: t('privacy.erase.title', { email: found.value.email }),
    description: t('privacy.erase.description'),
    confirmLabel: t('privacy.erase.confirm'),
    danger: true
  })
  if (!ok) return
  erasing.value = true
  try {
    const result = await $fetch<ErasedPersonalData>('/api/privacy/erase', { method: 'POST', body: { email: found.value.email } })
    const deleted = Object.values(result.deleted).reduce((sum, count) => sum + count, 0)
    const kept = Object.values(result.kept).reduce((sum, count) => sum + count, 0)
    toast.add({ title: t('privacy.erase.done', { deleted }, deleted), description: kept ? t('privacy.erase.kept', { kept }, kept) : undefined, color: 'success' })
    await search()
  } catch (error) {
    toast.add({ title: t('privacy.erase.failed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    erasing.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="privacy" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <UDashboardNavbar :title="t('privacy.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full flex-col gap-6 lg:max-w-2xl">
        <p class="text-sm text-muted">
          {{ t('privacy.intro') }}
        </p>
        <form class="flex gap-2" @submit.prevent="search">
          <UInput
            v-model="email"
            type="email"
            required
            :aria-label="t('privacy.email')"
            :placeholder="t('privacy.email')"
            class="flex-1"
          />
          <UButton type="submit" :label="t('privacy.search')" :loading="searching" />
        </form>

        <template v-if="found">
          <UEmpty v-if="!found.kinds.length" icon="i-lucide-search-x" :description="t('privacy.nothing', { email: found.email })" />
          <UPageCard v-else :title="found.email" variant="subtle">
            <ul class="flex flex-col gap-2">
              <li v-for="kind in found.kinds" :key="kind.key" class="flex flex-col">
                <span class="font-medium">{{ label(kind.label) }}: {{ kind.records.length }}</span>
                <span v-if="kind.keepReason" class="text-sm text-muted">{{ label(kind.keepReason) }}</span>
              </li>
            </ul>
            <div class="flex flex-wrap justify-end gap-2">
              <UButton
                color="neutral"
                variant="outline"
                icon="i-lucide-download"
                :label="t('privacy.download')"
                @click="download"
              />
              <UButton
                color="error"
                icon="i-lucide-trash-2"
                :label="t('privacy.erase.button')"
                :loading="erasing"
                :disabled="!found.kinds.some(kind => kind.erasable)"
                @click="erase"
              />
            </div>
          </UPageCard>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
