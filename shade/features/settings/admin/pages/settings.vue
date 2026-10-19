<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { DEFAULT_SETTINGS, SiteSettings } from '../../shared/settings'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'settings.read' })

const { t, te } = useI18n()
const { nameOf, reload: reloadLanguages } = useLanguages()
const route = useRoute()
const router = useRouter()

useSeoMeta({ title: () => t('settings.settings.title') })

const can = useCan()
const readonly = computed(() => !can('settings.update'))
const toast = useToast()
const form = useTemplateRef('form')

const { data: saved, refresh } = await useFetch<SiteSettings>('/api/settings', { default: () => structuredClone(DEFAULT_SETTINGS) })
const state = reactive<SiteSettings>(structuredClone(toRaw(saved.value)))
watch(saved, value => Object.assign(state, structuredClone(toRaw(value))))

/**
 * The webhook URL is a secret: the API only ever sends it masked (`https://host/••••••••`), and it stays so until the
 * user chooses to replace it. Sending the mask back keeps the stored URL.
 */
const editingWebhook = ref(false)
const maskedWebhook = computed(() => saved.value.deployWebhookUrl ?? '')

const saving = ref(false)

/** Every time zone the browser knows, the stored one first if it is not among them. */
const timeZones = computed(() => {
  const known = Intl.supportedValuesOf('timeZone')
  return known.includes(state.timeZone) ? known : [state.timeZone, ...known]
})

/** One other language's own site name and SEO defaults (known issue 3.7); empty fields use the default language's. */
function translation(code: string) {
  state.translations ??= {}
  state.translations[code] ??= {}
  return state.translations[code]
}

/**
 * A value as it counts for changes: `translation()` adds an empty entry per language as soon as its fields render, and
 * an empty entry (or none at all) is no change, or the screen would ask before leaving when nothing was typed.
 */
function comparable(key: keyof SiteSettings, value: unknown): string {
  if (key !== 'translations' || !value) return JSON.stringify(value ?? null)
  const filled = Object.entries(value as Record<string, Record<string, unknown>>)
    .map(([code, fields]) => [code, Object.fromEntries(Object.entries(fields ?? {}).filter(([, field]) => field !== '' && field != null))] as const)
    .filter(([, fields]) => Object.keys(fields).length)
  return JSON.stringify(filled.length ? Object.fromEntries(filled) : null)
}

/** Only the top-level keys that differ from what was loaded. */
function changes(next: SiteSettings): Partial<SiteSettings> {
  const out: Partial<SiteSettings> = {}
  for (const key of Object.keys(next) as (keyof SiteSettings)[]) {
    if (comparable(key, next[key]) !== comparable(key, saved.value[key])) (out as Record<string, unknown>)[key] = next[key]
  }
  return out
}

// Asks before leaving with changes that are not saved (frontend plan step 5).
useUnsavedGuard(computed(() => Object.keys(changes(state)).length > 0))

/**
 * The plugins' sections (decision 0056), a tab each after the site's own: plugin configuration, so admins only
 * (`plugins.manage`), whatever else this editor may read here. Without them there are no tabs. The open tab is in the
 * address (`?tab=<plugin>-<section>`).
 */
const { settings: pluginSections } = usePluginParts()
const tabs = computed(() => [
  { label: t('app.settingsTabs.site'), value: 'site' },
  ...pluginSections.value.map(section => ({ label: te(section.label) ? t(section.label) : section.label, value: `${section.plugin}-${section.id}` }))
])
const tab = computed<string>({
  get: () => {
    const asked = String(route.query.tab ?? '')
    return tabs.value.some(item => item.value === asked) ? asked : 'site'
  },
  set: value => void router.replace({ query: { ...route.query, tab: value === 'site' ? undefined : value } })
})
const sectionOf = (value: unknown) => pluginSections.value.find(section => `${section.plugin}-${section.id}` === value)
const [DefineSite, ReuseSite] = createReusableTemplate()

async function onSubmit(event: FormSubmitEvent<SiteSettings>) {
  const patch = changes(event.data)
  if (!Object.keys(patch).length) {
    toast.add({ title: t('settings.settings.nothingChanged') })
    return
  }
  saving.value = true
  try {
    await $fetch('/api/settings', { method: 'PATCH', body: patch })
    await refresh()
    if (patch.languages) await reloadLanguages()
    editingWebhook.value = false
    toast.add({
      title: t('settings.settings.saved'),
      description: Object.keys(patch).some(key => key !== 'deployWebhookUrl') ? t('settings.siteWillRebuild') : undefined,
      color: 'success'
    })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: t('settings.settings.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="settings" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <UDashboardNavbar :title="t('settings.settings.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="!readonly && tab === 'site'"
            form="settings"
            type="submit"
            :label="t('common.actions.save')"
            :loading="saving"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <DefineSite>
        <UForm
          id="settings"
          ref="form"
          :validate-on="['input', 'change']"
          :disabled="readonly"
          :schema="SiteSettings"
          :state="state"
          class="flex flex-col gap-6"
          @submit="onSubmit"
        >
          <UPageCard :title="t('settings.settings.site.title')" variant="subtle">
            <UFormField :label="t('settings.settings.site.siteName')" name="siteName" required>
              <UInput v-model="state.siteName" class="w-full" />
            </UFormField>
            <UFormField
              :label="t('settings.settings.site.siteUrl')"
              name="siteUrl"
              :help="t('settings.settings.site.siteUrlHelp')"
              required
            >
              <UInput v-model="state.siteUrl" type="url" class="w-full" />
            </UFormField>
            <UFormField
              :label="t('settings.settings.site.timeZone')"
              name="timeZone"
              :help="t('settings.settings.site.timeZoneHelp')"
              required
            >
              <USelectMenu
                v-model="state.timeZone"
                :items="timeZones"
                class="w-full sm:w-80"
              />
            </UFormField>
            <!-- Where the editor's live preview comes from (decision 0047); empty: no live preview. -->
            <UFormField
              :label="t('settings.settings.site.previewUrl')"
              name="previewUrl"
              :help="t('settings.settings.site.previewUrlHelp')"
            >
              <UInput
                :model-value="state.previewUrl ?? ''"
                type="url"
                class="w-full"
                @update:model-value="value => state.previewUrl = String(value).trim() || null"
              />
            </UFormField>
          </UPageCard>

          <UPageCard :title="t('settings.settings.languages.title')" :description="t('settings.settings.languages.description')" variant="subtle">
            <UFormField
              :label="t('settings.settings.languages.default')"
              name="languages.default"
              :help="t('settings.settings.languages.defaultHelp')"
              required
            >
              <div class="flex items-center gap-2">
                <UInput v-model="state.languages.default" class="w-28" />
                <span class="text-sm text-muted">{{ nameOf(state.languages.default) }}</span>
              </div>
            </UFormField>
            <div class="flex flex-col gap-2">
              <p class="text-sm font-medium text-highlighted">
                {{ t('settings.settings.languages.others') }}
              </p>
              <p v-if="!state.languages.others.length" class="text-sm text-muted">
                {{ t('settings.settings.languages.none') }}
              </p>
              <div
                v-for="(other, index) in state.languages.others"
                :key="index"
                class="flex flex-wrap items-center gap-3"
              >
                <UFormField :name="`languages.others.${index}.code`" class="w-28">
                  <UInput v-model="other.code" :aria-label="t('settings.settings.languages.code')" class="w-full" />
                </UFormField>
                <span class="min-w-32 text-sm text-muted">{{ nameOf(other.code) }}</span>
                <USwitch v-model="other.visible" :label="other.visible ? t('settings.settings.languages.visible') : t('settings.settings.languages.hidden')" />
                <UButton
                  v-if="!readonly"
                  icon="i-lucide-x"
                  color="neutral"
                  variant="ghost"
                  :aria-label="t('settings.settings.languages.remove')"
                  @click="state.languages.others.splice(index, 1)"
                />
              </div>
              <UButton
                v-if="!readonly"
                icon="i-lucide-plus"
                color="neutral"
                variant="outline"
                class="w-fit"
                :label="t('settings.settings.languages.add')"
                @click="state.languages.others.push({ code: '', visible: false })"
              />
              <p class="text-sm text-muted">
                {{ t('settings.settings.languages.hiddenHelp') }}
              </p>
            </div>
          </UPageCard>

          <UPageCard :title="t('settings.settings.seo.title')" variant="subtle">
            <UFormField :label="t('settings.settings.seo.titleTemplate')" name="defaultSeo.titleTemplate" :help="t('settings.settings.seo.titleTemplateHelp')">
              <UInput v-model="state.defaultSeo.titleTemplate" class="w-full" />
            </UFormField>
            <UFormField :label="t('settings.settings.seo.description')" name="defaultSeo.description">
              <UTextarea v-model="state.defaultSeo.description" :rows="3" class="w-full" />
            </UFormField>
            <UFormField :label="t('settings.settings.seo.image')" name="defaultSeo.image">
              <FieldImage
                v-model="state.defaultSeo.image"
                :field="{ kind: 'image', name: 'image', label: t('settings.settings.seo.image'), aspectRatio: '1200/630' }"
              />
            </UFormField>
          </UPageCard>

          <UPageCard
            v-for="other in state.languages.others.filter(entry => entry.code)"
            :key="other.code"
            :title="t('settings.settings.perLanguage.title', { language: nameOf(other.code) })"
            :description="t('settings.settings.perLanguage.description')"
            variant="subtle"
          >
            <UFormField :label="t('settings.settings.site.siteName')" :name="`translations.${other.code}.siteName`">
              <UInput v-model="translation(other.code).siteName" :placeholder="state.siteName" class="w-full" />
            </UFormField>
            <UFormField
              :label="t('settings.settings.seo.titleTemplate')"
              :name="`translations.${other.code}.titleTemplate`"
              :help="t('settings.settings.seo.titleTemplateHelp')"
            >
              <UInput v-model="translation(other.code).titleTemplate" :placeholder="state.defaultSeo.titleTemplate" class="w-full" />
            </UFormField>
            <UFormField :label="t('settings.settings.seo.description')" :name="`translations.${other.code}.description`">
              <UTextarea
                v-model="translation(other.code).description"
                :placeholder="state.defaultSeo.description"
                :rows="3"
                class="w-full"
              />
            </UFormField>
          </UPageCard>

          <UPageCard :title="t('settings.settings.deployment.title')" :description="t('settings.settings.deployment.description')" variant="subtle">
            <UFormField :label="t('settings.settings.deployment.webhookUrl')" name="deployWebhookUrl">
              <div v-if="saved.deployWebhookUrl && !editingWebhook" class="flex items-center gap-2">
                <UInput :model-value="maskedWebhook" readonly class="w-full font-mono" />
                <UButton
                  v-if="!readonly"
                  color="neutral"
                  variant="outline"
                  :label="t('settings.settings.deployment.replace')"
                  @click="editingWebhook = true; state.deployWebhookUrl = null"
                />
              </div>
              <UInput
                v-else
                :model-value="state.deployWebhookUrl ?? ''"
                type="url"
                placeholder="https://…"
                class="w-full"
                @update:model-value="state.deployWebhookUrl = String($event) || null"
              />
            </UFormField>
          </UPageCard>
        </UForm>

        <!-- The navbar's Save is for the form above; the cards below save on their own, and say so. -->
        <USeparator :label="t('settings.settings.savedApart')" />

        <!-- Saved on its own: other sites showing this content (decision 0041). -->
        <FrontendsCard />

        <!-- Saved on its own: how long personal data is kept (decision 0026). -->
        <RetentionSettings />

        <!-- Saved on its own: which security alerts are on (decision 0054); admins only. -->
        <ErrorAlertSettings v-if="can('errors.read')" />
      </DefineSite>

      <div class="mx-auto flex w-full flex-col gap-6 lg:max-w-2xl">
        <UTabs
          v-if="pluginSections.length"
          v-model="tab"
          :items="tabs"
          variant="link"
          class="w-full"
          :ui="{ content: 'flex flex-col gap-6 pt-4' }"
          data-testid="settings-tabs"
        >
          <template #content="{ item }">
            <ReuseSite v-if="item.value === 'site'" />
            <PluginPart
              v-else-if="sectionOf(item.value)"
              :part="sectionOf(item.value)!"
              :attrs="{ plugin: sectionOf(item.value)!.plugin }"
            />
          </template>
        </UTabs>
        <ReuseSite v-else />
      </div>
    </template>
  </UDashboardPanel>
</template>
