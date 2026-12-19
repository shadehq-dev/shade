<script setup lang="ts">
import { THEME_PRESETS, contrastFailures, resolveTheme, type ThemePresetId, type Theme } from '../../shared/appearance.ts'

// How the admin looks for this team member (decision 0012 point 12): a preset, then a few values on top. The screen
// shows the theme as it is picked (useAppearance.preview) and puts the saved one back when it is left unsaved.
const { t } = useI18n()
const toast = useToast()
const can = useCan()
useSeoMeta({ title: () => t('team.appearance.title') })

const appearance = useAppearance()
await appearance.load().catch(() => null)

const saved = computed(() => appearance.appearance.value?.theme ?? resolveTheme({}).theme)
const draft = ref<Theme>({ ...saved.value })

const presetIds = Object.keys(THEME_PRESETS) as ThemePresetId[]
/** The preset the draft still equals, if any: changing a value on top leaves none picked ("Your own values"). */
const presetId = computed<ThemePresetId | 'custom'>(() => presetIds.find(id => JSON.stringify(THEME_PRESETS[id]) === JSON.stringify(draft.value)) ?? 'custom')
const presetItems = computed(() => [
  ...presetIds.map(id => ({ value: id, label: t(`team.appearance.presets.${id}.name`), description: t(`team.appearance.presets.${id}.description`) })),
  ...(presetId.value === 'custom' ? [{ value: 'custom', label: t('team.appearance.custom.name'), description: t('team.appearance.custom.description') }] : [])
])
function pick(value: string) {
  if (value !== 'custom') draft.value = { ...THEME_PRESETS[value as ThemePresetId] }
}

// The accent is typed as a colour; the field holds what was typed, the theme only a valid colour (or none).
const accentText = ref(draft.value.accent ?? '')
const accentSyntaxError = computed(() => accentText.value.trim() && !/^#[0-9a-f]{6}$/i.test(accentText.value.trim()) ? t('team.appearance.accentInvalid') : '')
watch(accentText, (text) => {
  const value = text.trim().toLowerCase()
  if (!value) draft.value = { ...draft.value, accent: null }
  else if (/^#[0-9a-f]{6}$/.test(value)) draft.value = { ...draft.value, accent: value }
})
watch(() => draft.value.accent, (accent) => {
  if (accent !== null || !accentText.value.trim()) accentText.value = accent ?? ''
})

/** Contrast the server would refuse, shown live next to the accent: which pair, in which mode. */
const contrastError = computed(() => {
  const [first] = contrastFailures(draft.value)
  return first ? t(`team.errors.contrast.${first.pair}.${first.mode}`, { ratio: first.ratio.toFixed(1) }) : ''
})
/** What the server refused (ground and accent both show on the accent field, as ground has no field of its own). */
const serverError = ref('')
const failure = ref('')
const accentError = computed(() => accentSyntaxError.value || serverError.value || contrastError.value || undefined)

/** Set when the page itself puts a theme in `draft` (after a save or a reset): the admin already shows it, nothing to preview. */
let adopted = false
watch(draft, (theme) => {
  if (adopted) {
    adopted = false
    return
  }
  serverError.value = ''
  failure.value = ''
  // A half-typed number is not a theme yet.
  if (Number.isInteger(theme.corners)) appearance.preview(theme)
}, { deep: true })
const leave = () => appearance.revert()
onBeforeRouteLeave(leave)
onBeforeUnmount(leave)

const formErrors = ref({
  setErrors(errors: { name: string, message: string }[]) {
    const own = errors.filter(error => /(^|\.)(accent|ground)$/.test(error.name))
    serverError.value = own.map(error => error.message).join(' ')
    failure.value = errors.filter(error => !own.includes(error)).map(error => error.message).join(' ')
  }
})

function options<T extends string>(group: string, values: readonly T[]) {
  return values.map(value => ({ value, label: t(`team.appearance.${group}.${value}`) }))
}
const modeOptions = computed(() => options('mode', ['system', 'light', 'dark']))
const densityOptions = computed(() => options('density', ['roomy', 'standard', 'compact']))
const labelOptions = computed(() => options('labels', ['sans', 'mono']))
const cardOptions = computed(() => options('cards', ['filled', 'outlined']))
const sectionOptions = computed(() => options('activeSection', ['pill', 'outline', 'solid']))
const sidebarOptions = computed(() => options('sidebar', ['expanded', 'rail']))

/** One request: the answer is the theme now in use, which the admin applies (and drops the preview). */
async function send(path: string, theme: Theme | null) {
  const answer = await $fetch<Parameters<typeof appearance.use>[0]>(path, { method: 'PUT', body: { theme } })
  appearance.use(answer)
  adopted = true
  draft.value = { ...answer.theme }
}
const { busy, run: saveOwn } = useApiAction(async () => {
  await send('/api/me/appearance', draft.value)
  toast.add({ title: t('team.appearance.savedOwn'), color: 'success' })
}, { failed: 'team.appearance.saveFailed', form: formErrors })
const { run: saveTeam } = useApiAction(async () => {
  await send('/api/settings/appearance', draft.value)
  toast.add({ title: t('team.appearance.savedTeam'), color: 'success' })
}, { failed: 'team.appearance.saveFailed', form: formErrors, busy })
const { run: reset } = useApiAction(async () => {
  await send('/api/me/appearance', null)
  toast.add({ title: t('team.appearance.resetDone'), color: 'success' })
}, { failed: 'team.appearance.saveFailed', busy })
</script>

<template>
  <UDashboardPanel id="appearance">
    <template #header>
      <AdminTopBar :title="t('team.appearance.title')" />
    </template>

    <template #body>
      <AdminPage :intro="t('team.appearance.intro')">
        <form class="flex flex-col gap-8" data-testid="appearance" @submit.prevent="saveOwn()">
          <section aria-labelledby="appearance-theme" class="flex flex-col gap-3">
            <h2 id="appearance-theme" class="text-sm font-semibold text-highlighted">
              {{ t('team.appearance.theme') }}
            </h2>
            <URadioGroup
              :model-value="presetId"
              :items="presetItems"
              variant="card"
              orientation="horizontal"
              :legend="t('team.appearance.theme')"
              :ui="{ fieldset: 'form-grid w-full', legend: 'sr-only' }"
              @update:model-value="pick(String($event))"
            />
            <p class="reading-measure text-sm text-muted">
              {{ t('team.appearance.modulesLater') }}
            </p>
          </section>

          <section aria-labelledby="appearance-yours" class="flex flex-col gap-3">
            <h2 id="appearance-yours" class="text-sm font-semibold text-highlighted">
              {{ t('team.appearance.yours') }}
            </h2>
            <p class="reading-measure text-sm text-muted">
              {{ t('team.appearance.yoursHelp') }}
            </p>
            <AdminFormGrid>
              <UFormField :label="t('team.appearance.fields.mode')" :help="t('team.appearance.modeHelp')">
                <USelect v-model="draft.mode" :items="modeOptions" class="w-full" />
              </UFormField>
              <UFormField :label="t('team.appearance.fields.accent')" :help="t('team.appearance.accentHelp')" :error="accentError">
                <UInput
                  v-model="accentText"
                  placeholder="#1d4ed8"
                  autocomplete="off"
                  spellcheck="false"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('team.appearance.fields.corners', { px: draft.corners })">
                <UInput
                  v-model.number="draft.corners"
                  type="number"
                  min="0"
                  max="28"
                  step="1"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('team.appearance.fields.density')">
                <USelect v-model="draft.density" :items="densityOptions" class="w-full" />
              </UFormField>
              <UFormField :label="t('team.appearance.fields.labels')">
                <USelect v-model="draft.labels" :items="labelOptions" class="w-full" />
              </UFormField>
              <UFormField :label="t('team.appearance.fields.cards')">
                <USelect v-model="draft.cards" :items="cardOptions" class="w-full" />
              </UFormField>
              <UFormField :label="t('team.appearance.fields.activeSection')">
                <USelect v-model="draft.activeSection" :items="sectionOptions" class="w-full" />
              </UFormField>
              <UFormField :label="t('team.appearance.fields.sidebar')" :help="t('team.appearance.sidebarHelp')">
                <USelect v-model="draft.sidebar" :items="sidebarOptions" class="w-full" />
              </UFormField>
            </AdminFormGrid>
          </section>

          <!-- The field's own error is only read when it has focus: this says it when it appears. -->
          <p
            class="sr-only"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-testid="appearance-error"
          >
            {{ accentError }}
          </p>
          <UAlert
            v-if="failure"
            color="error"
            variant="subtle"
            :description="failure"
            role="alert"
          />

          <div class="flex flex-wrap items-center gap-3">
            <UButton
              type="submit"
              :label="t('team.appearance.saveOwn')"
              :loading="busy"
              :disabled="busy"
            />
            <UButton
              v-if="can('settings.update')"
              type="button"
              color="neutral"
              variant="outline"
              :label="t('team.appearance.saveTeam')"
              :disabled="busy"
              data-testid="appearance-team"
              @click="saveTeam()"
            />
            <UButton
              type="button"
              color="neutral"
              variant="ghost"
              :label="t('team.appearance.reset')"
              :disabled="busy"
              @click="reset()"
            />
          </div>
          <p class="reading-measure text-sm text-muted">
            {{ t('team.appearance.contrastNote') }}
          </p>
        </form>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
