<script setup lang="ts">
import type { Release } from '../../../shared/releases'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'releases.read' })

/**
 * Releases (decision 0038): open ones, with how many pages and entries they hold and when they go live, and the ones
 * published before. *New release* starts one; pages and entries are added from their editor.
 */
const { t, locale } = useI18n()
const toast = useToast()
const can = useCan()
useSeoMeta({ title: () => t('publishing.releases.title') })

const { data: releases, error, refresh } = await useFetch<Release[]>('/api/releases', { default: () => [] })
const open = computed(() => releases.value.filter(release => release.status === 'open'))
const published = computed(() => releases.value.filter(release => release.status === 'published'))
const when = (iso: string) => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

const creating = ref(false)
const name = ref('')
const description = ref('')
const busy = ref(false)

async function create() {
  busy.value = true
  try {
    const release = await $fetch<Release>('/api/releases', { method: 'POST', body: { name: name.value, description: description.value } })
    creating.value = false
    await navigateTo(`/releases/${release.id}`)
  } catch (error) {
    toast.add({ title: t('publishing.releases.createFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="releases">
    <template #header>
      <UDashboardNavbar :title="t('publishing.releases.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="can('releases.manage')"
            icon="i-lucide-plus"
            :label="t('publishing.releases.new')"
            @click="creating = true; name = ''; description = ''"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <p class="text-sm text-muted">
          {{ t('publishing.releases.intro') }}
        </p>

        <section class="flex flex-col gap-3">
          <h2 class="font-semibold text-highlighted">
            {{ t('publishing.releases.open') }}
          </h2>
          <ListError v-if="error" :error="error" @retry="refresh()" />
          <ListEmpty v-else-if="!open.length" icon="i-lucide-package" :title="t('publishing.releases.noneOpen')" />
          <UCard v-for="release in open" :key="release.id" :data-testid="`release-${release.id}`">
            <div class="flex flex-col gap-1 text-sm">
              <div class="flex flex-wrap items-center gap-2">
                <NuxtLink :to="`/releases/${release.id}`" class="font-medium text-highlighted hover:underline">
                  {{ release.name }}
                </NuxtLink>
                <UBadge
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  :label="t('publishing.releases.items', { count: release.itemCount }, release.itemCount)"
                />
                <UBadge
                  v-if="release.scheduledAt"
                  color="info"
                  variant="subtle"
                  size="sm"
                  icon="i-lucide-calendar-clock"
                  :label="t('publishing.releases.goesLive', { when: when(release.scheduledAt) })"
                />
                <UBadge
                  v-if="release.error"
                  color="error"
                  variant="subtle"
                  size="sm"
                  :label="t('publishing.releases.lastFailed')"
                />
              </div>
              <p v-if="release.description" class="text-muted">
                {{ release.description }}
              </p>
            </div>
          </UCard>
        </section>

        <section v-if="published.length" class="flex flex-col gap-3">
          <h2 class="font-semibold text-highlighted">
            {{ t('publishing.releases.published') }}
          </h2>
          <ul class="flex flex-col divide-y divide-default rounded-md text-sm ring ring-default">
            <li v-for="release in published" :key="release.id" class="flex flex-wrap items-center gap-2 px-3 py-2">
              <NuxtLink :to="`/releases/${release.id}`" class="font-medium text-highlighted hover:underline">
                {{ release.name }}
              </NuxtLink>
              <span class="text-muted">
                {{ t('publishing.releases.publishedBy', { name: release.publishedBy?.name ?? '—', when: release.publishedAt ? when(release.publishedAt) : '' }) }}
              </span>
            </li>
          </ul>
        </section>
      </div>

      <UModal v-model:open="creating" :title="t('publishing.releases.new')">
        <template #body>
          <!-- A form, so Enter in the name creates the release; the button in the footer submits it. -->
          <form id="release-create" class="flex flex-col gap-3" @submit.prevent="name.trim() && create()">
            <UFormField :label="t('publishing.releases.name')" name="name" required>
              <UInput v-model="name" class="w-full" :placeholder="t('publishing.releases.namePlaceholder')" />
            </UFormField>
            <UFormField :label="t('publishing.releases.description')" name="description">
              <UTextarea v-model="description" :rows="2" class="w-full" />
            </UFormField>
          </form>
        </template>
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('common.actions.cancel')"
              @click="creating = false"
            />
            <UButton
              type="submit"
              form="release-create"
              :label="t('publishing.releases.create')"
              :loading="busy"
              :disabled="!name.trim()"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
