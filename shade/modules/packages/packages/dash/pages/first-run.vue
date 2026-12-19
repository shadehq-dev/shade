<script setup lang="ts">
import type { FirstRunOverview, FirstRunResult } from '../../shared/first-run'

/**
 * The first run on the owner link (decision 0019 point 5.5, batch RS6d): after the owner account is made, this screen
 * asks the site's language first — the API sets it before any package is fetched (audit A4) — then a preset:
 * website, or shop and bookings marked "coming" until they ship, or bare. The catalogue's fetch address is shown in
 * plain words (decision 0001 point 10), and the optional sample content (RS6f) when the preset has some. Choosing
 * installs through RS6c's pipeline; the progress and the restart follow (`RestartProgress`). When the step is done
 * (or `SHADE_PRESET` chose already at the owner's first sign-in), the API answers null and this leads home.
 */
definePageMeta({ layout: false })
const { t, locale } = useI18n()
useSeoMeta({ title: () => t('packages.firstRun.title') })

const overview = await $fetch<FirstRunOverview | null>('/api/packages/first-run')
if (!overview) {
  await navigateTo('/', { replace: true })
  throw new Error('the first run is already done')
}

const textOf = (texts: { en: string, nl?: string } | undefined) => texts ? (texts as Record<string, string>)[locale.value] ?? texts.en : ''

const language = ref(overview.languages.some(l => l.code === 'en') ? 'en' : overview.languages[0]!.code)
const preset = ref<string>('bare')
const sampleContent = ref(false)
const loading = ref(false)
const errorMessage = ref<string>()
const result = ref<FirstRunResult>()
const following = ref(false)

const presetTitle = (id: string, manifest: FirstRunOverview['presets'][number]['manifest']) =>
  manifest ? textOf(manifest.title) : t(`packages.firstRun.presets.${id}`)
const presetDescription = (manifest: FirstRunOverview['presets'][number]['manifest']) =>
  manifest?.description ? textOf(manifest.description) : undefined
// The preset's manifest sets the language the first run starts with (audit A4: language before any package).
const shipped = overview.presets.find(f => f.manifest && !f.bare)
if (shipped?.manifest) language.value = shipped.manifest.language
const selected = computed(() => overview.presets.find(f => f.id === preset.value))

async function onSubmit() {
  loading.value = true
  errorMessage.value = undefined
  try {
    result.value = await $fetch<FirstRunResult>('/api/packages/first-run', {
      method: 'POST',
      body: { language: language.value, preset: preset.value, sampleContent: sampleContent.value }
    })
    // The pipeline asked for a restart (not for bare): follow it as an admin's restart does.
    if (result.value.restartRequestedAt) following.value = true
    else await navigateTo({ path: '/profile', query: { secure: 'owner' } })
  } catch (error) {
    errorMessage.value = apiErrorMessage(error)
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="flex min-h-svh items-center justify-center p-4">
    <UPageCard class="w-full max-w-lg" variant="subtle">
      <div class="mb-6 flex flex-col items-center gap-2 text-center">
        <h1 class="text-xl font-semibold text-highlighted" data-testid="first-run-title">
          {{ t('packages.firstRun.title') }}
        </h1>
        <p class="text-sm text-muted">
          {{ t('packages.firstRun.intro') }}
        </p>
      </div>

      <div v-if="!result" class="flex flex-col gap-6">
        <UFormField :label="t('packages.firstRun.language')" name="language" required>
          <USelect
            v-model="language"
            :items="overview.languages.map(l => ({ label: l.name, value: l.code }))"
            class="w-full"
            data-testid="first-run-language"
          />
        </UFormField>

        <fieldset class="flex flex-col gap-2">
          <legend class="text-sm font-medium text-highlighted">
            {{ t('packages.firstRun.preset') }}
          </legend>
          <button
            v-for="item in overview.presets"
            :key="item.id"
            type="button"
            :disabled="!item.manifest && !item.bare"
            :aria-pressed="preset === item.id"
            :data-testid="`first-run-preset-${item.id}`"
            class="rounded-lg border p-3 text-left disabled:cursor-not-allowed disabled:opacity-60"
            :class="preset === item.id ? 'border-primary bg-primary/5' : 'border-default'"
            @click="preset = item.id"
          >
            <span class="flex items-center gap-2 font-medium text-highlighted">
              {{ presetTitle(item.id, item.manifest) }}
              <UBadge
                v-if="!item.manifest && !item.bare"
                color="neutral"
                variant="subtle"
                size="sm"
              >
                {{ t('packages.firstRun.coming') }}
              </UBadge>
            </span>
            <span v-if="presetDescription(item.manifest)" class="mt-1 block text-sm text-muted">
              {{ presetDescription(item.manifest) }}
            </span>
          </button>
        </fieldset>

        <UCheckbox
          v-if="selected?.manifest?.sampleContent"
          v-model="sampleContent"
          :label="t('packages.firstRun.sampleContent')"
          data-testid="first-run-sample-content"
        />

        <p v-if="overview.catalogue" class="text-sm text-muted" data-testid="first-run-catalogue">
          {{ t('packages.firstRun.fetchFrom', { where: overview.catalogue.label }) }}
        </p>

        <UAlert
          v-if="errorMessage"
          color="error"
          variant="subtle"
          :description="errorMessage"
        />
        <UButton
          type="button"
          :label="t('packages.firstRun.submit')"
          block
          :loading="loading"
          data-testid="first-run-submit"
          @click="onSubmit"
        />
      </div>

      <div v-else class="flex flex-col gap-4" data-testid="first-run-progress">
        <p class="text-sm text-muted">
          {{ t('packages.firstRun.done', { preset: result.preset, language: result.language }) }}
        </p>
        <ul v-if="result.installed.length" class="flex flex-col gap-1 text-sm">
          <li v-for="item in result.installed" :key="item.name" :data-testid="`first-run-installed-${item.name}`">
            {{ item.name }} {{ item.version }}
          </li>
        </ul>
      </div>
    </UPageCard>
    <RestartProgress v-model:open="following" />
  </div>
</template>
