<script setup lang="ts">
import { DEFAULT_SETTINGS, SiteSettings, type SiteSettingsView } from '@shadestack/core/schema'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'settings.read' })

const { t } = useI18n()
const { nameOf, reload: reloadLanguages } = useLanguages()

useSeoMeta({ title: () => t('settings.settings.title') })

const can = useCan()
const { offModules } = useInstalledModuleSwitch()
const readonly = computed(() => !can('settings.update'))
const toast = useToast()
const form = useTemplateRef('form')

const { data: loaded, refresh } = await useFetch<SiteSettingsView>('/api/settings', { default: () => ({ ...structuredClone(DEFAULT_SETTINGS), updatedAt: null }) })
// The settings as saved; when they were (`updatedAt`) goes back with each save, so one made on a stale form is refused.
const saved = computed<SiteSettings>(() => {
  const { updatedAt: _, ...settings } = loaded.value
  return settings
})
// The draft, and the question before leaving with changes that are not saved (frontend plan step 5). Keys compare as
// `changes()` compares them, and an empty one (an empty translation) counts as absent.
const { state, markSaved } = useSettingsForm(saved, {
  comparable: value => Object.fromEntries((Object.keys(value) as (keyof SiteSettings)[]).map(key => [key, comparable(key, value[key])]).filter(([, text]) => text !== 'null'))
})

/**
 * The cards and the settings each saves (UI review 5e: every card saves on its own). The per-language cards share
 * `translations`. One unsaved-changes question covers them all (`useSettingsForm`).
 */
type Card = 'site' | 'languages' | 'seo' | 'translations'
const CARDS: Record<Card, (keyof SiteSettings)[]> = {
  site: ['siteName', 'siteUrl', 'timeZone'],
  languages: ['languages'],
  seo: ['defaultSeo'],
  translations: ['translations']
}
/** The card saving now, if any: its button shows it, and the others wait. */
const savingCard = ref<Card | null>(null)
/** The card whose save was refused because someone else saved the settings meanwhile (the concurrency pass). */
const changedCard = ref<Card | null>(null)

/** Every time zone the browser knows, the stored one first if it is not among them. */
const timeZones = computed(() => {
  const known = Intl.supportedValuesOf('timeZone')
  return known.includes(state.value.timeZone) ? known : [state.value.timeZone, ...known]
})

/** One other language's own site name and SEO defaults (known issue 3.7); empty fields use the default language's. */
function translation(code: string) {
  state.value.translations ??= {}
  state.value.translations[code] ??= {}
  return state.value.translations[code]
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

/** A card's settings that differ from what was loaded. */
function changes(card: Card): Partial<SiteSettings> {
  const out: Partial<SiteSettings> = {}
  for (const key of CARDS[card]) {
    if (comparable(key, state.value[key]) !== comparable(key, saved.value[key])) (out as Record<string, unknown>)[key] = state.value[key]
  }
  return out
}
const cardDirty = (card: Card) => Object.keys(changes(card)).length > 0

// The modules' settings sections (decision 0012) are on each module's settings page (navigation rework N1).
const [DefineSite, ReuseSite] = createReusableTemplate()

/** A card named in the address (`#languages`, from search, navigation rework N2): scrolled to once the cards are there. */
const route = useRoute()
async function scrollToCard() {
  if (!route.hash) return
  await nextTick()
  document.getElementById(route.hash.slice(1))?.scrollIntoView({ block: 'start' })
}
// Once the screen is there, and again once the cards that load their own data (retention, frontends) have their height.
onMounted(() => {
  void scrollToCard()
  setTimeout(() => void scrollToCard(), 500)
})
watch(() => route.hash, () => void scrollToCard())
const [DefineCardSave, ReuseCardSave] = createReusableTemplate<{ card: Card }>()

/** Saves one card: only its settings; what is typed in the other cards stays, unsaved. */
async function saveCard(card: Card) {
  // A copy: what is typed while the save runs is not what was sent.
  const patch = JSON.parse(JSON.stringify(changes(card))) as Partial<SiteSettings>
  if (savingCard.value || changedCard.value === card || !Object.keys(patch).length) return
  savingCard.value = card
  try {
    await $fetch('/api/settings', { method: 'PATCH', body: { ...patch, baseUpdatedAt: loaded.value.updatedAt } })
    // What the server stored for these (a trimmed name, say) replaces what was typed.
    markSaved(patch)
    // Reloading replaces the whole draft: put back what the other cards hold.
    const others = Object.fromEntries((Object.keys(state.value) as (keyof SiteSettings)[])
      .filter(key => !CARDS[card].includes(key))
      .map(key => [key, JSON.parse(JSON.stringify(state.value[key] ?? null))]))
    await refresh()
    await nextTick()
    Object.assign(state.value, others)
    if (patch.languages) await reloadLanguages()
    // The admin shows every date in the site's time zone, which comes with the signed-in team member.
    if (patch.timeZone) await useSession().fetch({ force: true })
    toast.add({ title: t('settings.settings.saved'), description: t('settings.siteWillRebuild'), color: 'success' })
  } catch (error) {
    if (isChangedMeanwhile(error)) {
      changedCard.value = card
      return
    }
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    const unshown = unshownIssueReasons(error, form.value)
    if (!fieldErrors.length || unshown.length) toast.add({ title: t('settings.settings.saveFailed'), description: unshown.length ? unshown.join('; ') : apiErrorMessage(error), color: 'error' })
  } finally {
    savingCard.value = null
  }
}

/** Loads the settings as saved now, after someone else's save: this card's changes go, what the others hold stays. */
async function reloadCard(card: Card) {
  const others = Object.fromEntries((Object.keys(state.value) as (keyof SiteSettings)[])
    .filter(key => !CARDS[card].includes(key))
    .map(key => [key, JSON.parse(JSON.stringify(state.value[key] ?? null))]))
  await refresh()
  await nextTick()
  Object.assign(state.value, others, Object.fromEntries(CARDS[card].map(key => [key, JSON.parse(JSON.stringify(saved.value[key] ?? null))])))
  changedCard.value = null
}
</script>

<template>
  <UDashboardPanel id="settings" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <AdminTopBar :title="t('settings.settings.title')" />
    </template>

    <template #body>
      <DefineCardSave v-slot="{ card }">
        <ChangedMeanwhileAlert v-if="changedCard === card" :test-id="`settings-changed-${card}`" @reload="reloadCard(card)" />
        <div v-if="!readonly" class="flex justify-end">
          <UButton
            :label="t('common.actions.save')"
            :loading="savingCard === card"
            :disabled="!cardDirty(card) || !!savingCard || changedCard === card"
            :data-testid="`settings-save-${card}`"
            @click="saveCard(card)"
          />
        </div>
      </DefineCardSave>
      <DefineSite>
        <UForm
          ref="form"
          :validate-on="['input', 'change']"
          :disabled="readonly"
          :schema="SiteSettings"
          :state="state"
          class="contents"
          @submit.prevent
        >
          <UPageCard
            id="site"
            :title="t('settings.settings.site.title')"
            variant="subtle"
            class="scroll-mt-4"
          >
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
            <ReuseCardSave card="site" />
          </UPageCard>

          <UPageCard
            id="languages"
            :title="t('settings.settings.languages.title')"
            :description="t('settings.settings.languages.description')"
            variant="subtle"
            class="scroll-mt-4"
          >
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
                  :title="t('settings.settings.languages.remove')"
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
            <ReuseCardSave card="languages" />
          </UPageCard>

          <UPageCard
            id="seo"
            :title="t('settings.settings.seo.title')"
            variant="subtle"
            class="scroll-mt-4"
          >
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
            <ReuseCardSave card="seo" />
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
            <ReuseCardSave card="translations" />
          </UPageCard>
        </UForm>

        <!-- Saved on its own: other sites showing this content (decision 0016). -->
        <FrontendsCard id="frontends" class="scroll-mt-4" />
        <!-- Saved on its own: the caches in front of the site, the frontends, the API and media (decision 0016 point 11); admins only. -->
        <PurgeTargetsCard v-if="can('settings.update')" id="purge" class="scroll-mt-4" />

        <!-- Saved on its own: how long personal data is kept (decision 0017). -->
        <RetentionSettings id="retention" class="scroll-mt-4" />

        <!-- Saved on its own: which security alerts are on (decision 0018); admins only. -->
        <ErrorAlertSettings v-if="can('errors.read')" id="security-alerts" class="scroll-mt-4" />
        <!-- Saved on its own: when backups run and how many are kept, and how they are doing (decision 0007 point 9); admins only. -->
        <BackupSettings v-if="can('errors.read')" id="backups" class="scroll-mt-4" />
        <!-- The whole instance as one readable .tar, beside the backup (decision 0007 point 11); admins only. -->
        <InstanceExportCard v-if="can('instance.export')" id="export" class="scroll-mt-4" />
        <!-- Saved on its own: which switchable modules are on (decision 0003 point 20.5); admins only. -->
        <ModuleSwitches v-if="can('modules.manage')" id="modules" class="scroll-mt-4" />
        <!-- Building the search index again (decision 0008 point 12.4); admins only, while search is on. -->
        <SearchIndexCard v-if="can('settings.update') && !offModules.includes('search')" id="search-index" class="scroll-mt-4" />
        <!-- The background data migrations, with Pause, Resume and Retry (decision 0004 point 6.1); admins only. -->
        <DataMigrationsCard v-if="can('modules.manage')" id="data-migrations" class="scroll-mt-4" />
        <!-- The update preview from a release file and the update history (decision 0004 point 6); admins only. -->
        <UpdatesCard v-if="can('upgrades.read')" id="updates" class="scroll-mt-4" />
        <!-- Saved on its own: maintenance mode (decision 0004 point 14); admins only. -->
        <MaintenanceSwitch v-if="can('maintenance.manage')" id="maintenance" class="scroll-mt-4" />
        <!-- What this instance uses of the operator's limits (decision 0004 point 15); anyone who may read the settings. -->
        <UsageCard v-if="can('settings.read')" id="usage" class="scroll-mt-4" />
      </DefineSite>

      <AdminPage>
        <!-- While APP_SECRET is rotated: what is left to seal again (decision 0007 point 12); admins only. -->
        <SecretsRotationAlert v-if="can('errors.read')" class="mb-6" />
        <AdminFormGrid>
          <ReuseSite />
        </AdminFormGrid>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
