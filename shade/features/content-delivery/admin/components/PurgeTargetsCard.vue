<script setup lang="ts">
import type { EntityDescriptor } from '../../../../modules/content/entries/shared/index.ts'
import type { Frontend } from '../../shared/frontends'
import { isCdnDriver, PURGE_DRIVERS, type PurgeDriverName, type PurgeFront, type PurgeTarget, type PurgeTargetCreated, type PurgeTargetList } from '../../shared/purge-targets'

/**
 * The caches in front of what SHADE serves (decision 0016 point 11): admins add a purge target (Cloudflare, Fastly,
 * Netlify or a signed purge webhook), edit one (RS5i: the generated form), send a test purge, see how the last purge
 * went and remove it. A CDN's token is never shown again; a purge webhook's signing secret is shown once.
 * Clear cache now purges every target at once.
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()

const { data, refresh } = await useFetch<PurgeTargetList>('/api/purge-targets', { default: () => ({ targets: [], cdnLikely: false }) })
const { data: frontends } = await useFetch<Frontend[]>('/api/frontends', { default: () => [] })
// The purge target being edited in the generated form (RS5i), with the entity's descriptor the form builds from.
const { data: purgeDescriptor } = await useFetch<EntityDescriptor>('/api/purge-targets/descriptor')
const editing = ref<string | null>(null)
const editingName = computed(() => data.value.targets.find(target => target.id === editing.value)?.name ?? '')
async function edited() {
  editing.value = null
  await refresh()
}

const adding = ref(false)
const form = reactive({ name: '', fronts: 'site' as PurgeFront, frontendId: '', driver: 'cloudflare' as PurgeDriverName, cdnId: '', token: '', url: '' })
const errors = ref<Record<string, string>>({})
/** A new purge webhook's signing secret, shown this once. */
const secret = ref<string | null>(null)

const frontsItems = computed(() => (['site', 'frontend', 'api', 'media'] as const).map(value => ({ value, label: t(`contentDelivery.purge.fronts.${value}`) })))
const driverItems = computed(() => PURGE_DRIVERS.map(value => ({ value, label: t(`contentDelivery.purge.drivers.${value}`) })))
const frontendItems = computed(() => frontends.value.map(frontend => ({ value: frontend.id, label: frontend.name })))

function open() {
  Object.assign(form, { name: '', fronts: 'site', frontendId: '', driver: 'cloudflare', cdnId: '', token: '', url: '' })
  errors.value = {}
  secret.value = null
  adding.value = true
}

const { busy: saving, run: save } = useApiAction(async () => {
  errors.value = {}
  const body = {
    name: form.name,
    fronts: form.fronts,
    frontendId: form.fronts === 'frontend' ? form.frontendId || null : null,
    driver: form.driver,
    ...(isCdnDriver(form.driver) ? { cdnId: form.cdnId, token: form.token } : { url: form.url })
  }
  try {
    const created = await $fetch<PurgeTargetCreated>('/api/purge-targets', { method: 'POST', body })
    await refresh()
    toast.add({ title: t('contentDelivery.purge.saved'), color: 'success' })
    if (created.secret) secret.value = created.secret
    else adding.value = false
  } catch (error) {
    errors.value = Object.fromEntries(apiFormErrors(error).map(issue => [issue.name, issue.message]))
    if (!Object.keys(errors.value).length) throw error
  }
}, { failed: 'contentDelivery.purge.saveFailed' })

const copySecret = useCopy(secret, { copied: () => t('contentDelivery.purge.copied'), failed: () => t('contentDelivery.purge.copyFailed') })

/** The target being tested, for its button's spinner. */
const testing = ref<string | null>(null)
async function test(target: PurgeTarget) {
  testing.value = target.id
  try {
    const outcome = await $fetch<{ ok: boolean, error: string | null }>(`/api/purge-targets/${target.id}/test`, { method: 'POST' })
    await refresh()
    toast.add(outcome.ok
      ? { title: t('contentDelivery.purge.testOk', { name: target.name }), color: 'success' }
      : { title: t('contentDelivery.purge.testFailed', { name: target.name }), description: t(`contentDelivery.purge.errors.${outcome.error}`), color: 'error' })
  } catch (error) {
    toast.add({ title: t('contentDelivery.purge.testFailed', { name: target.name }), description: apiErrorMessage(error), color: 'error' })
  } finally {
    testing.value = null
  }
}

async function remove(target: PurgeTarget) {
  const ok = await confirm({ title: t('contentDelivery.purge.removeTitle', { name: target.name }), description: t('contentDelivery.purge.removeDescription'), confirmLabel: t('common.actions.delete'), danger: true })
  if (!ok) return
  await $fetch(`/api/purge-targets/${target.id}`, { method: 'DELETE' })
  await refresh()
}

const { busy: clearing, run: clearNow } = useApiAction(async () => {
  const { targets } = await $fetch<{ targets: number }>('/api/purge-targets/clear', { method: 'POST' })
  await refresh()
  toast.add(targets
    ? { title: t('contentDelivery.purge.cleared'), color: 'success' }
    : { title: t('contentDelivery.purge.noneSet'), description: t('contentDelivery.purge.noneSetHelp'), color: 'warning' })
}, { failed: 'contentDelivery.purge.clearFailed' })

/** What it is in front of, with the frontend's name. */
function frontsLabel(target: PurgeTarget): string {
  const frontend = target.frontendId ? frontends.value.find(item => item.id === target.frontendId) : undefined
  return frontend ? `${t('contentDelivery.purge.fronts.frontend')}: ${frontend.name}` : t(`contentDelivery.purge.fronts.${target.fronts}`)
}

/** When it is purged: a site or a frontend with a build hook only after its builder reports a build that worked. */
function whenPurged(target: PurgeTarget): string {
  if (target.fronts === 'frontend') {
    const frontend = frontends.value.find(item => item.id === target.frontendId)
    return t(frontend?.buildHookUrl ? 'contentDelivery.purge.when.afterReport' : 'contentDelivery.purge.when.onPublish')
  }
  return t(`contentDelivery.purge.when.${target.fronts === 'site' ? 'afterReport' : target.fronts === 'api' ? 'onPublishTag' : 'onDelete'}`)
}
</script>

<template>
  <UPageCard
    :title="t('contentDelivery.purge.title')"
    :description="t('contentDelivery.purge.description')"
    variant="subtle"
    data-testid="purge-targets"
  >
    <UAlert
      v-if="!data.targets.length && data.cdnLikely"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      :title="t('contentDelivery.purge.noPurgeTitle')"
      :description="t('contentDelivery.purge.noPurge')"
      data-testid="purge-none-warning"
    />

    <ul v-if="data.targets.length" class="flex flex-col divide-y divide-default text-sm">
      <li
        v-for="target in data.targets"
        :key="target.id"
        class="flex flex-wrap items-center gap-2 py-2"
        data-testid="purge-target"
      >
        <span class="font-medium text-highlighted">{{ target.name }}</span>
        <span class="text-muted">{{ frontsLabel(target) }} · {{ t(`contentDelivery.purge.drivers.${target.driver}`) }}</span>
        <UBadge
          v-if="target.lastPurge"
          :color="target.lastPurge.ok ? 'success' : 'error'"
          variant="subtle"
          size="sm"
          :label="target.lastPurge.ok ? t('contentDelivery.purge.purged', { when: formatDate(target.lastPurge.at) }) : t('contentDelivery.purge.purgeFailed', { when: formatDate(target.lastPurge.at) })"
          data-testid="purge-last"
        />
        <span v-else class="text-xs text-dimmed">{{ t('contentDelivery.purge.never') }}</span>
        <span v-if="target.waiting" class="text-xs text-dimmed">{{ t('contentDelivery.purge.waiting') }}</span>
        <div class="ms-auto flex gap-1">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-pencil"
            :aria-label="t('contentDelivery.purge.edit', { name: target.name })"
            :title="t('contentDelivery.purge.edit', { name: target.name })"
            data-testid="purge-edit"
            @click="editing = target.id"
          />
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-lucide-send"
            :loading="testing === target.id"
            :label="t('contentDelivery.purge.test')"
            @click="test(target)"
          />
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-trash-2"
            :aria-label="t('contentDelivery.purge.remove', { name: target.name })"
            :title="t('contentDelivery.purge.remove', { name: target.name })"
            @click="remove(target)"
          />
        </div>
        <span class="order-last basis-full text-xs text-muted">
          {{ whenPurged(target) }}
          <template v-if="isCdnDriver(target.driver) && target.tokenSaved"> {{ t('contentDelivery.purge.tokenSaved') }}</template>
        </span>
        <span v-if="target.lastPurge && !target.lastPurge.ok && target.lastPurge.error" class="order-last basis-full text-xs text-error" data-testid="purge-error">
          {{ t(`contentDelivery.purge.errors.${target.lastPurge.error}`, { status: target.lastPurge.status ?? '' }) }}
        </span>
      </li>
    </ul>
    <p v-else class="text-sm text-muted">
      {{ t('contentDelivery.purge.none') }}
    </p>

    <div v-if="adding" class="flex flex-col gap-3">
      <div v-if="secret" class="flex flex-col gap-3" data-testid="purge-secret">
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('contentDelivery.purge.copyNow')"
          :description="t('contentDelivery.purge.notShownAgain')"
        />
        <UInput
          :model-value="secret"
          readonly
          class="w-full font-mono"
          :aria-label="t('contentDelivery.purge.secret')"
        >
          <template #trailing>
            <UButton
              icon="i-lucide-copy"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="t('contentDelivery.purge.copy')"
              :title="t('contentDelivery.purge.copy')"
              @click="copySecret"
            />
          </template>
        </UInput>
        <UButton :label="t('contentDelivery.purge.done')" class="w-fit" @click="adding = false" />
      </div>
      <form v-else class="flex flex-col gap-3" @submit.prevent="save">
        <UFormField
          :label="t('contentDelivery.purge.name')"
          name="name"
          required
          :error="errors.name"
        >
          <UInput v-model="form.name" class="w-full" />
        </UFormField>
        <UFormField :label="t('contentDelivery.purge.frontsLabel')" name="fronts" :help="t('contentDelivery.purge.frontsHelp')">
          <USelect v-model="form.fronts" :items="frontsItems" class="w-full" />
        </UFormField>
        <UFormField
          v-if="form.fronts === 'frontend'"
          :label="t('contentDelivery.purge.frontend')"
          name="frontendId"
          required
          :error="errors.frontendId"
        >
          <USelect v-model="form.frontendId" :items="frontendItems" class="w-full" />
        </UFormField>
        <UFormField :label="t('contentDelivery.purge.driver')" name="driver">
          <USelect v-model="form.driver" :items="driverItems" class="w-full" />
        </UFormField>
        <template v-if="isCdnDriver(form.driver)">
          <UFormField
            :label="t(`contentDelivery.purge.ids.${form.driver}.label`)"
            name="cdnId"
            required
            :help="t(`contentDelivery.purge.ids.${form.driver}.help`)"
            :error="errors.cdnId"
          >
            <UInput v-model="form.cdnId" class="w-full font-mono" autocomplete="off" />
          </UFormField>
          <UFormField
            :label="t('contentDelivery.purge.token')"
            name="token"
            required
            :help="t(`contentDelivery.purge.ids.${form.driver}.token`)"
            :error="errors.token"
          >
            <UInput
              v-model="form.token"
              type="password"
              class="w-full"
              autocomplete="off"
            />
          </UFormField>
        </template>
        <UFormField
          v-else
          :label="t('contentDelivery.purge.url')"
          name="url"
          required
          :help="t('contentDelivery.purge.urlHelp')"
          :error="errors.url"
        >
          <UInput v-model="form.url" placeholder="https://cache.example.org/purge" class="w-full" />
        </UFormField>
        <div class="flex gap-2">
          <UButton type="submit" :label="t('common.actions.save')" :loading="saving" />
          <UButton
            color="neutral"
            variant="ghost"
            :label="t('common.actions.cancel')"
            @click="adding = false"
          />
        </div>
      </form>
    </div>
    <div v-else class="flex flex-wrap gap-2">
      <UButton
        color="neutral"
        variant="outline"
        icon="i-lucide-plus"
        :label="t('contentDelivery.purge.add')"
        @click="open"
      />
      <UButton
        v-if="data.targets.length && can('rebuild.trigger')"
        color="neutral"
        variant="outline"
        icon="i-lucide-eraser"
        :loading="clearing"
        :label="t('contentDelivery.purge.clearNow')"
        @click="clearNow"
      />
    </div>
  </UPageCard>

  <UModal
    :open="editing !== null"
    :title="t('contentDelivery.purge.editTitle', { name: editingName })"
    @update:open="value => { if (!value) editing = null }"
  >
    <template #body>
      <EntityForm
        v-if="purgeDescriptor && editing"
        :id="editing"
        :descriptor="purgeDescriptor"
        data-testid="purge-edit-form"
        @saved="edited"
        @deleted="edited"
      />
    </template>
  </UModal>
</template>
