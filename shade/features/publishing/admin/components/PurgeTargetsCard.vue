<script setup lang="ts">
import type { Frontend } from '../../shared/frontends'
import { isCdnDriver, PURGE_DRIVERS, type PurgeDriverName, type PurgeFront, type PurgeTarget, type PurgeTargetCreated, type PurgeTargetList } from '../../shared/purge-targets'

/**
 * The caches in front of what SHADE serves (decision 0017 point 11): admins add a purge target (Cloudflare, Fastly,
 * Netlify or a signed purge webhook), send a test purge, see how the last purge went and remove it. A CDN's token is
 * never shown again; a purge webhook's signing secret is shown once. Clear cache now purges every target at once.
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()

const { data, refresh } = await useFetch<PurgeTargetList>('/api/purge-targets', { default: () => ({ targets: [], cdnLikely: false }) })
const { data: frontends } = await useFetch<Frontend[]>('/api/frontends', { default: () => [] })

const adding = ref(false)
const form = reactive({ name: '', fronts: 'site' as PurgeFront, frontendId: '', driver: 'cloudflare' as PurgeDriverName, zoneId: '', token: '', url: '' })
const errors = ref<Record<string, string>>({})
/** A new purge webhook's signing secret, shown this once. */
const secret = ref<string | null>(null)

const frontsItems = computed(() => (['site', 'frontend', 'api', 'media'] as const).map(value => ({ value, label: t(`publishing.purge.fronts.${value}`) })))
const driverItems = computed(() => PURGE_DRIVERS.map(value => ({ value, label: t(`publishing.purge.drivers.${value}`) })))
const frontendItems = computed(() => frontends.value.map(frontend => ({ value: frontend.id, label: frontend.name })))

function open() {
  Object.assign(form, { name: '', fronts: 'site', frontendId: '', driver: 'cloudflare', zoneId: '', token: '', url: '' })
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
    ...(isCdnDriver(form.driver) ? { zoneId: form.zoneId, token: form.token } : { url: form.url })
  }
  try {
    const created = await $fetch<PurgeTargetCreated>('/api/purge-targets', { method: 'POST', body })
    await refresh()
    toast.add({ title: t('publishing.purge.saved'), color: 'success' })
    if (created.secret) secret.value = created.secret
    else adding.value = false
  } catch (error) {
    errors.value = Object.fromEntries(apiFormErrors(error).map(issue => [issue.name, issue.message]))
    if (!Object.keys(errors.value).length) throw error
  }
}, { failed: 'publishing.purge.saveFailed' })

async function copySecret() {
  try {
    await navigator.clipboard.writeText(secret.value ?? '')
    toast.add({ title: t('publishing.purge.copied'), color: 'success' })
  } catch {
    toast.add({ title: t('publishing.purge.copyFailed'), color: 'warning' })
  }
}

/** The target being tested, for its button's spinner. */
const testing = ref<string | null>(null)
async function test(target: PurgeTarget) {
  testing.value = target.id
  try {
    const outcome = await $fetch<{ ok: boolean, error: string | null }>(`/api/purge-targets/${target.id}/test`, { method: 'POST' })
    await refresh()
    toast.add(outcome.ok
      ? { title: t('publishing.purge.testOk', { name: target.name }), color: 'success' }
      : { title: t('publishing.purge.testFailed', { name: target.name }), description: t(`publishing.purge.errors.${outcome.error}`), color: 'error' })
  } catch (error) {
    toast.add({ title: t('publishing.purge.testFailed', { name: target.name }), description: apiErrorMessage(error), color: 'error' })
  } finally {
    testing.value = null
  }
}

async function remove(target: PurgeTarget) {
  const ok = await confirm({ title: t('publishing.purge.removeTitle', { name: target.name }), description: t('publishing.purge.removeDescription'), confirmLabel: t('common.actions.delete'), danger: true })
  if (!ok) return
  await $fetch(`/api/purge-targets/${target.id}`, { method: 'DELETE' })
  await refresh()
}

const { busy: clearing, run: clearNow } = useApiAction(async () => {
  const { targets } = await $fetch<{ targets: number }>('/api/purge-targets/clear', { method: 'POST' })
  await refresh()
  toast.add(targets
    ? { title: t('publishing.purge.cleared'), color: 'success' }
    : { title: t('publishing.purge.noneSet'), description: t('publishing.purge.noneSetHelp'), color: 'warning' })
}, { failed: 'publishing.purge.clearFailed' })

/** What it is in front of, with the frontend's name. */
function frontsLabel(target: PurgeTarget): string {
  const frontend = target.frontendId ? frontends.value.find(item => item.id === target.frontendId) : undefined
  return frontend ? `${t('publishing.purge.fronts.frontend')}: ${frontend.name}` : t(`publishing.purge.fronts.${target.fronts}`)
}

/** When it is purged: a site or a frontend with a build hook only after its builder reports a build that worked. */
function whenPurged(target: PurgeTarget): string {
  if (target.fronts === 'frontend') {
    const frontend = frontends.value.find(item => item.id === target.frontendId)
    return t(frontend?.buildHookUrl ? 'publishing.purge.when.afterReport' : 'publishing.purge.when.onPublish')
  }
  return t(`publishing.purge.when.${target.fronts === 'site' ? 'afterReport' : target.fronts === 'api' ? 'onPublishTag' : 'onDelete'}`)
}
</script>

<template>
  <UPageCard
    :title="t('publishing.purge.title')"
    :description="t('publishing.purge.description')"
    variant="subtle"
    data-testid="purge-targets"
  >
    <UAlert
      v-if="!data.targets.length && data.cdnLikely"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      :title="t('publishing.purge.noPurgeTitle')"
      :description="t('publishing.purge.noPurge')"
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
        <span class="text-muted">{{ frontsLabel(target) }} · {{ t(`publishing.purge.drivers.${target.driver}`) }}</span>
        <UBadge
          v-if="target.lastPurge"
          :color="target.lastPurge.ok ? 'success' : 'error'"
          variant="subtle"
          size="sm"
          :label="target.lastPurge.ok ? t('publishing.purge.purged', { when: formatDate(target.lastPurge.at) }) : t('publishing.purge.purgeFailed', { when: formatDate(target.lastPurge.at) })"
          data-testid="purge-last"
        />
        <span v-else class="text-xs text-dimmed">{{ t('publishing.purge.never') }}</span>
        <span v-if="target.waiting" class="text-xs text-dimmed">{{ t('publishing.purge.waiting') }}</span>
        <div class="ms-auto flex gap-1">
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-lucide-send"
            :loading="testing === target.id"
            :label="t('publishing.purge.test')"
            @click="test(target)"
          />
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-trash-2"
            :aria-label="t('publishing.purge.remove', { name: target.name })"
            :title="t('publishing.purge.remove', { name: target.name })"
            @click="remove(target)"
          />
        </div>
        <span class="order-last basis-full text-xs text-muted">
          {{ whenPurged(target) }}
          <template v-if="isCdnDriver(target.driver) && target.tokenSaved"> {{ t('publishing.purge.tokenSaved') }}</template>
        </span>
        <span v-if="target.lastPurge && !target.lastPurge.ok && target.lastPurge.error" class="order-last basis-full text-xs text-error" data-testid="purge-error">
          {{ t(`publishing.purge.errors.${target.lastPurge.error}`, { status: target.lastPurge.status ?? '' }) }}
        </span>
      </li>
    </ul>
    <p v-else class="text-sm text-muted">
      {{ t('publishing.purge.none') }}
    </p>

    <div v-if="adding" class="flex flex-col gap-3">
      <div v-if="secret" class="flex flex-col gap-3" data-testid="purge-secret">
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('publishing.purge.copyNow')"
          :description="t('publishing.purge.notShownAgain')"
        />
        <UInput
          :model-value="secret"
          readonly
          class="w-full font-mono"
          :aria-label="t('publishing.purge.secret')"
        >
          <template #trailing>
            <UButton
              icon="i-lucide-copy"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="t('publishing.purge.copy')"
              :title="t('publishing.purge.copy')"
              @click="copySecret"
            />
          </template>
        </UInput>
        <UButton :label="t('publishing.purge.done')" class="w-fit" @click="adding = false" />
      </div>
      <form v-else class="flex flex-col gap-3" @submit.prevent="save">
        <UFormField
          :label="t('publishing.purge.name')"
          name="name"
          required
          :error="errors.name"
        >
          <UInput v-model="form.name" class="w-full" />
        </UFormField>
        <UFormField :label="t('publishing.purge.frontsLabel')" name="fronts" :help="t('publishing.purge.frontsHelp')">
          <USelect v-model="form.fronts" :items="frontsItems" class="w-full" />
        </UFormField>
        <UFormField
          v-if="form.fronts === 'frontend'"
          :label="t('publishing.purge.frontend')"
          name="frontendId"
          required
          :error="errors.frontendId"
        >
          <USelect v-model="form.frontendId" :items="frontendItems" class="w-full" />
        </UFormField>
        <UFormField :label="t('publishing.purge.driver')" name="driver">
          <USelect v-model="form.driver" :items="driverItems" class="w-full" />
        </UFormField>
        <template v-if="isCdnDriver(form.driver)">
          <UFormField
            :label="t(`publishing.purge.ids.${form.driver}.label`)"
            name="zoneId"
            required
            :help="t(`publishing.purge.ids.${form.driver}.help`)"
            :error="errors.zoneId"
          >
            <UInput v-model="form.zoneId" class="w-full font-mono" autocomplete="off" />
          </UFormField>
          <UFormField
            :label="t('publishing.purge.token')"
            name="token"
            required
            :help="t(`publishing.purge.ids.${form.driver}.token`)"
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
          :label="t('publishing.purge.url')"
          name="url"
          required
          :help="t('publishing.purge.urlHelp')"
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
        :label="t('publishing.purge.add')"
        @click="open"
      />
      <UButton
        v-if="data.targets.length && can('rebuild.trigger')"
        color="neutral"
        variant="outline"
        icon="i-lucide-eraser"
        :loading="clearing"
        :label="t('publishing.purge.clearNow')"
        @click="clearNow"
      />
    </div>
  </UPageCard>
</template>
