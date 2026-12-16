<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { CreateApiTokenInput, type CreatedApiToken, type TeamMember } from '../../../shared/auth.ts'
import type { Paginated } from '../../../../../../kernel/common.ts'
import { TOKEN_PRESETS, presetActions } from '../../utils/token-presets.ts'

/**
 * A new API token, on a page of its own so there is room to choose: the token's details on the left, and for an
 * automation token its actions (presets, search, groups) with a summary of what is picked beside them. The token's value
 * is shown once, on this page, after it is made (decision 0010 point 14).
 */

definePageMeta({ can: 'tokens.manage' })
const { t } = useI18n()
const nameOf = useActionLabel()
useSeoMeta({ title: () => t('team.tokens.createTitle') })
const toast = useToast()

/** Every team member, page by page (the API pages by 100), for the **Acts as** list. */
const { data: teamMembers } = await useAsyncData('token-new-team-members', async () => {
  const all: TeamMember[] = []
  for (let page = 1; ; page++) {
    const result = await $fetch<Paginated<TeamMember>>('/api/team', { query: { page, perPage: 100 } })
    all.push(...result.items)
    if (all.length >= result.total || !result.items.length) return all
  }
}, { default: () => [] })
/** What the signed-in admin may give an automation token: their own actions, without those that stay with people. */
const { data: automationActions } = await useFetch<string[]>('/api/tokens/actions', { default: () => [] })

const state = reactive<Partial<CreateApiTokenInput>>({ name: undefined, kind: 'read', teamMemberId: undefined, expiresAt: null, grants: {}, actions: [] })
const chosenActions = computed({
  get: () => state.actions ?? [],
  set: (actions: string[]) => {
    state.actions = actions
  }
})
/** Collections a data token may be given (pages are not a collection here). */
// The site's pages (entries with an address of their own) are never a data token's (decision 0010).
const grantable = computed(() => useCollections().groups.flatMap(group => group.collections).filter(collection => !collection.linkable))
const accessItems = computed(() => [
  { label: t('team.tokens.access.none'), value: 'none' },
  { label: t('team.tokens.access.read'), value: 'read' },
  { label: t('team.tokens.access.write'), value: 'write' }
])
function setAccess(slug: string, access: string) {
  const others = Object.entries(state.grants ?? {}).filter(([name]) => name !== slug)
  state.grants = Object.fromEntries(access === 'none' ? others : [...others, [slug, access as 'read' | 'write']])
}
/** The raw token, shown once after creation. */
const created = ref<CreatedApiToken | null>(null)

/** MCP tokens act as an AI team member; read tokens as anyone with read access. Deactivated team members are not offered. */
const owners = computed(() => teamMembers.value.filter(teamMember => teamMember.active && (state.kind !== 'mcp' || teamMember.role === 'ai')))
const automation = computed(() => state.kind === 'automation')
const expiry = ref<'never' | '30' | '90' | '365'>('never')
// An automation token acts as whoever makes it, and always expires.
watch(() => state.kind, () => {
  if (state.teamMemberId && (automation.value || !owners.value.some(teamMember => teamMember.id === state.teamMemberId))) state.teamMemberId = undefined
  if (automation.value && expiry.value === 'never') expiry.value = '90'
})
const expiries = computed(() => [
  ...(automation.value ? [] : [{ label: t('team.tokens.expiry.never'), value: 'never' }]),
  { label: t('team.tokens.expiry.days', { days: 30 }), value: '30' },
  { label: t('team.tokens.expiry.days', { days: 90 }), value: '90' },
  { label: t('team.tokens.expiry.year'), value: '365' }
])
const kinds = computed(() => [
  { label: t('team.tokens.kinds.build'), value: 'build' },
  { label: t('team.tokens.kinds.read'), value: 'read' },
  { label: t('team.tokens.kinds.mcp'), value: 'mcp' },
  { label: t('team.tokens.kinds.data'), value: 'data' },
  { label: t('team.tokens.kinds.automation'), value: 'automation' }
])

const search = ref('')
const presets = computed(() => TOKEN_PRESETS.map(preset => ({ ...preset, picks: presetActions(preset, automationActions.value) })))
/** The preset whose picks are exactly what is chosen, for its pill to show as on. */
const activePreset = computed(() => presets.value.find(preset => preset.picks.length && preset.picks.length === chosenActions.value.length && preset.picks.every(action => chosenActions.value.includes(action)))?.key)
/** What is picked, named, grouped by area for the summary. */
const summary = computed(() => {
  const groups = new Map<string, { label: string, verbs: string[] }>()
  for (const action of chosenActions.value) {
    const name = nameOf(action)
    const key = name.areaLabel.trim().toLowerCase()
    if (!groups.has(key)) groups.set(key, { label: name.areaLabel, verbs: [] })
    groups.get(key)!.verbs.push(name.verbLabel)
  }
  return [...groups.values()]
})

const { busy: creating, run: create } = useApiAction(async (event: FormSubmitEvent<CreateApiTokenInput>) => {
  const expiresAt = expiry.value === 'never' ? null : new Date(Date.now() + Number(expiry.value) * 86_400_000).toISOString()
  const body = { ...event.data, expiresAt, grants: state.kind === 'data' ? state.grants : {}, actions: automation.value ? state.actions : [] }
  created.value = await $fetch<CreatedApiToken>('/api/tokens', { method: 'POST', body })
}, { failed: 'team.tokens.createFailed' })

/** The value is shown once: leaving the page by any way but Done asks first, and so does closing or reloading the tab. */
const finished = ref(false)
const confirm = useConfirm()
onBeforeRouteLeave(async () => {
  if (!created.value || finished.value) return true
  return await confirm({
    title: t('team.tokens.leave.title'),
    description: t('team.tokens.leave.description'),
    confirmLabel: t('team.tokens.leave.confirm'),
    cancelLabel: t('team.tokens.leave.stay'),
    danger: true
  })
})
useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
  if (created.value && !finished.value) event.preventDefault()
})
function done() {
  finished.value = true
  return navigateTo('/tokens')
}

async function copyToken() {
  await navigator.clipboard.writeText(created.value!.raw)
  toast.add({ title: t('team.tokens.copied'), color: 'success' })
}
</script>

<template>
  <UDashboardPanel id="tokens-new">
    <template #header>
      <AdminTopBar :title="t('team.tokens.createTitle')">
        <template #right>
          <UButton
            v-if="!created"
            :label="t('team.tokens.backToTokens')"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="outline"
            to="/tokens"
          />
        </template>
      </AdminTopBar>
    </template>

    <template #body>
      <div v-if="created" class="flex max-w-xl flex-col gap-4">
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('team.tokens.copyNow')"
          :description="t('team.tokens.notShownAgain')"
        />
        <UInput :model-value="created.raw" readonly class="w-full font-mono">
          <template #trailing>
            <UButton
              icon="i-lucide-copy"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="t('team.tokens.copy')"
              :title="t('team.tokens.copy')"
              @click="copyToken"
            />
          </template>
        </UInput>
        <UButton :label="t('team.tokens.done')" class="w-fit self-end" @click="done" />
      </div>

      <UForm
        v-else
        :validate-on="['input', 'change']"
        :schema="CreateApiTokenInput"
        :state="state"
        class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]"
        @submit="create"
      >
        <div class="flex min-w-0 flex-col gap-4">
          <div class="grid gap-4 sm:grid-cols-2">
            <UFormField
              :label="t('team.fields.name')"
              name="name"
              required
              :help="t('team.tokens.nameHelp')"
            >
              <UInput v-model="state.name" class="w-full" />
            </UFormField>
            <UFormField :label="t('team.tokens.columns.kind')" name="kind" required>
              <USelect
                v-model="state.kind"
                :items="kinds"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField v-if="automation" :label="t('team.tokens.actsAs')" name="teamMemberId">
              <p class="text-sm text-muted">
                {{ t('team.tokens.automationActsAs') }}
              </p>
            </UFormField>
            <UFormField
              v-else
              :label="t('team.tokens.actsAs')"
              name="teamMemberId"
              :help="t('team.tokens.actsAsHelp')"
            >
              <USelect
                v-model="state.teamMemberId"
                :items="owners.map(u => ({ label: `${u.name} (${t(`team.roles.${u.role}`)})`, value: u.id }))"
                value-key="value"
                :placeholder="t('team.tokens.me')"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('team.tokens.columns.expires')" name="expiresAt" :help="automation ? t('team.tokens.automationExpiry') : undefined">
              <USelect
                v-model="expiry"
                :items="expiries"
                value-key="value"
                class="w-full"
              />
            </UFormField>
          </div>

          <UFormField
            v-if="state.kind === 'data'"
            :label="t('team.tokens.collections')"
            name="grants"
            :help="t('team.tokens.collectionsHelp')"
          >
            <div class="flex flex-col gap-2" data-testid="token-grants">
              <div v-for="collection in grantable" :key="collection.slug" class="flex items-center justify-between gap-3">
                <span class="text-sm">{{ collection.labels.plural }}</span>
                <USelect
                  :model-value="state.grants?.[collection.slug] ?? 'none'"
                  :items="accessItems"
                  value-key="value"
                  :aria-label="`${collection.labels.plural}: ${t('team.tokens.collections')}`"
                  class="w-40"
                  @update:model-value="setAccess(collection.slug, String($event))"
                />
              </div>
            </div>
          </UFormField>

          <UFormField
            v-if="automation"
            :label="t('team.tokens.actions')"
            name="actions"
            required
            :help="t('team.tokens.actionsHelp')"
          >
            <div class="flex flex-col gap-3">
              <div
                class="flex flex-wrap items-center gap-2"
                role="group"
                :aria-label="t('team.tokens.presets.title')"
                data-testid="token-presets"
              >
                <span class="text-sm text-muted">{{ t('team.tokens.presets.title') }}</span>
                <UButton
                  v-for="preset in presets"
                  :key="preset.key"
                  :label="t(`team.tokens.presets.${preset.key}`)"
                  :title="t(`team.tokens.presets.${preset.key}Help`)"
                  :variant="activePreset === preset.key ? 'solid' : 'outline'"
                  :color="activePreset === preset.key ? 'primary' : 'neutral'"
                  :aria-pressed="activePreset === preset.key"
                  :disabled="!preset.picks.length"
                  size="sm"
                  class="rounded-full"
                  :data-testid="`token-preset-${preset.key}`"
                  @click="chosenActions = preset.picks"
                />
                <UButton
                  v-if="chosenActions.length"
                  :label="t('team.tokens.presets.clear')"
                  variant="link"
                  color="neutral"
                  size="sm"
                  @click="chosenActions = []"
                />
              </div>
              <UInput
                v-model="search"
                type="search"
                icon="i-lucide-search"
                :placeholder="t('team.tokens.presets.search')"
                :aria-label="t('team.tokens.presets.search')"
                variant="outline"
                class="w-full"
                data-testid="token-actions-search"
              />
              <ActionPicker
                v-model="chosenActions"
                :actions="automationActions"
                :search="search"
                data-testid="token-actions-picker"
              />
            </div>
          </UFormField>
        </div>

        <aside class="flex flex-col gap-4 rounded-xl p-4 ring ring-default lg:sticky lg:top-4" data-testid="token-summary" :aria-label="t('team.tokens.summary.title')">
          <h2 class="font-medium text-highlighted">
            {{ t('team.tokens.summary.title') }}
          </h2>
          <dl class="flex flex-col gap-2 text-sm">
            <div class="flex justify-between gap-3">
              <dt class="text-muted">
                {{ t('team.tokens.columns.kind') }}
              </dt>
              <dd>{{ t(`team.tokens.kindNames.${state.kind ?? 'read'}`) }}</dd>
            </div>
            <div class="flex justify-between gap-3">
              <dt class="text-muted">
                {{ t('team.tokens.columns.expires') }}
              </dt>
              <dd>{{ expiries.find(item => item.value === expiry)?.label }}</dd>
            </div>
          </dl>
          <div v-if="automation" class="flex flex-col gap-2 text-sm">
            <p class="font-medium" data-testid="token-summary-count">
              {{ t('team.tokens.actionCount', chosenActions.length) }}
            </p>
            <p v-if="!chosenActions.length" class="text-muted">
              {{ t('team.tokens.summary.none') }}
            </p>
            <ul v-else class="flex max-h-72 flex-col gap-1 overflow-y-auto">
              <li v-for="group in summary" :key="group.label">
                <span class="font-medium">{{ group.label }}</span>
                <span class="text-muted">: {{ group.verbs.join(', ') }}</span>
              </li>
            </ul>
          </div>
          <div class="flex flex-wrap justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :label="t('common.actions.cancel')"
              to="/tokens"
            />
            <UButton type="submit" :label="t('team.tokens.submit')" :loading="creating" />
          </div>
        </aside>
      </UForm>
    </template>
  </UDashboardPanel>
</template>
