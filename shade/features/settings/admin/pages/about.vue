<script setup lang="ts">
import type { AboutShade, ThirdPartyLicence } from '../../shared/about'

/**
 * About SHADE (decision 0005, amended 28 October 2026): its version and licence, the NOTICE read from the running
 * build (so a fork that keeps the file shows it here too), and the licences of the third-party packages in the build.
 * Every signed-in team member sees it, from the team member menu.
 */
const { t } = useI18n()

useSeoMeta({ title: () => t('settings.about.title') })

const { data: about, error, refresh } = await useFetch<AboutShade>('/api/about')

const filter = ref('')
const packages = computed<ThirdPartyLicence[]>(() => {
  const words = filter.value.trim().toLowerCase()
  const all = about.value?.thirdParty ?? []
  return words ? all.filter((item: ThirdPartyLicence) => item.name.toLowerCase().includes(words) || item.license.toLowerCase().includes(words)) : all
})
</script>

<template>
  <UDashboardPanel id="about" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <UDashboardNavbar :title="t('settings.about.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage v-if="error">
        <ListError :error="error" @retry="refresh()" />
      </AdminPage>
      <AdminPage v-else-if="about" data-testid="about">
        <section class="flex flex-col gap-2">
          <h2 class="text-lg font-semibold text-highlighted">
            {{ t('settings.about.version', { version: about.version }) }}
          </h2>
          <p class="text-sm text-muted">
            {{ t('settings.about.licence') }}
          </p>
          <p class="text-sm text-muted">
            {{ t('settings.about.brand') }}
          </p>
        </section>

        <section class="flex flex-col gap-2" aria-labelledby="about-notice">
          <h2 id="about-notice" class="text-base font-semibold text-highlighted">
            {{ t('settings.about.notice') }}
          </h2>
          <pre v-if="about.notice" class="overflow-x-auto rounded-lg bg-elevated p-4 font-mono text-sm whitespace-pre-wrap" data-testid="about-notice">{{ about.notice }}</pre>
          <UAlert
            v-else
            color="warning"
            variant="subtle"
            :description="t('settings.about.noNotice')"
          />
        </section>

        <section class="flex flex-col gap-3" aria-labelledby="about-third-party">
          <h2 id="about-third-party" class="text-base font-semibold text-highlighted">
            {{ t('settings.about.thirdParty') }}
          </h2>
          <template v-if="about.thirdParty">
            <p class="text-sm text-muted">
              {{ t('settings.about.thirdPartyHelp', { count: about.thirdParty.length }) }}
            </p>
            <UInput
              v-model="filter"
              icon="i-lucide-search"
              :placeholder="t('settings.about.filter')"
              :aria-label="t('settings.about.filter')"
              class="w-full sm:w-72"
            />
            <ul class="divide-y divide-default rounded-xl ring ring-default" data-testid="about-third-party">
              <li v-for="item in packages" :key="item.name" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
                <span class="min-w-0 break-all">
                  <span class="font-medium text-highlighted">{{ item.name }}</span>
                  <span class="ms-2 text-muted">{{ item.versions.join(', ') }}</span>
                </span>
                <code class="text-xs text-toned">{{ item.license }}</code>
              </li>
              <li v-if="!packages.length" class="px-3 py-2 text-sm text-muted">
                {{ t('settings.about.noMatch') }}
              </li>
            </ul>
          </template>
          <p v-else class="text-sm text-muted">
            {{ t('settings.about.noList') }}
          </p>
        </section>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
