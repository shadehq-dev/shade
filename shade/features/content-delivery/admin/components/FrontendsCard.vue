<script setup lang="ts">
import { buildHookProblem, isMaskedWebhook, type Frontend } from '../../shared/frontends'

/**
 * Frontends besides this website (decision 0016): other sites showing SHADE's content. Their visitors may use forms,
 * page views and accounts, and each rebuild calls their build hook. Saved on its own, not with the settings form.
 */
const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()

const { data: frontends, refresh } = await useFetch<Frontend[]>('/api/frontends', { default: () => [] })

const editing = ref<Frontend | 'new' | null>(null)
const form = reactive({ name: '', address: '', buildHookUrl: '', previewPath: '', linksPath: '' })
/** Whether saving was tried: an address that isn't one yet is pointed out only then, not while typing. */
const tried = ref(false)
/** Someone else changed the frontend since the form was opened (the concurrency pass): saving waits for a reload. */
const changedMeanwhile = ref(false)
function open(frontend: Frontend | 'new') {
  editing.value = frontend
  tried.value = false
  changedMeanwhile.value = false
  Object.assign(form, frontend === 'new'
    ? { name: '', address: '', buildHookUrl: '', previewPath: '', linksPath: '' }
    : { name: frontend.name, address: frontend.origin, buildHookUrl: frontend.buildHookUrl ?? '', previewPath: frontend.previewPath ?? '', linksPath: frontend.linksPath ?? '' })
}

/**
 * The build hook's problem by the rule the API saves and calls by (`buildHookProblem`): strictly https. The mask of a
 * stored hook stands for the stored address, whose problem the API gives.
 */
const webhookError = computed(() => {
  const value = form.buildHookUrl.trim()
  if (!value) return undefined
  const stored = editing.value && editing.value !== 'new' ? editing.value : null
  const problem = isMaskedWebhook(value) && stored && value === stored.buildHookUrl ? stored.buildHookProblem : buildHookProblem(value)
  if (problem === 'https') return t('contentDelivery.frontends.webhookHttps')
  if (problem === 'address' && tried.value) return t('contentDelivery.frontends.webhookAddress')
  return undefined
})

async function save() {
  tried.value = true
  if (webhookError.value || changedMeanwhile.value) return
  const body = { name: form.name, address: form.address, buildHookUrl: form.buildHookUrl.trim() || null, previewPath: form.previewPath.trim() || null, linksPath: form.linksPath.trim() || null }
  const target = editing.value
  try {
    if (target === 'new') await $fetch('/api/frontends', { method: 'POST', body })
    // With when it was loaded: a change someone else made since is not overwritten.
    else if (target) await $fetch(`/api/frontends/${target.id}`, { method: 'PUT', body: { ...body, baseUpdatedAt: target.updatedAt } })
    editing.value = null
    await refresh()
    toast.add({ title: t('contentDelivery.frontends.saved'), color: 'success' })
  } catch (error) {
    if (isChangedMeanwhile(error)) {
      changedMeanwhile.value = true
      return
    }
    toast.add({ title: t('contentDelivery.frontends.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

/** Loads the frontend as it is now into the form; what was changed here goes. */
const reload = useReloadedEditor(refresh, (id: string | undefined) => frontends.value.find(frontend => frontend.id === id), open, () => {
  editing.value = null
})
const reloadForm = () => reload(editing.value !== 'new' ? editing.value?.id : undefined)

async function remove(frontend: Frontend) {
  const ok = await confirm({ title: t('contentDelivery.frontends.removeTitle', { name: frontend.name }), description: t('contentDelivery.frontends.removeDescription'), confirmLabel: t('common.actions.delete'), danger: true })
  if (!ok) return
  await $fetch(`/api/frontends/${frontend.id}`, { method: 'DELETE' })
  await refresh()
}
</script>

<template>
  <UPageCard
    :title="t('contentDelivery.frontends.title')"
    :description="t('contentDelivery.frontends.description')"
    variant="subtle"
    data-testid="frontends"
  >
    <ul v-if="frontends.length" class="flex flex-col divide-y divide-default text-sm">
      <li v-for="frontend in frontends" :key="frontend.id" class="flex flex-wrap items-center gap-2 py-2">
        <span class="font-medium text-highlighted">{{ frontend.name }}</span>
        <span class="text-muted">{{ frontend.origin }}</span>
        <UBadge
          v-if="frontend.lastRebuild"
          :color="frontend.lastRebuild.ok ? 'success' : 'error'"
          variant="subtle"
          size="sm"
          :title="frontend.lastRebuild.error ? serverMessage(frontend.lastRebuild.error) : undefined"
          :label="frontend.lastRebuild.ok ? t('contentDelivery.frontends.rebuilt', { when: formatDate(frontend.lastRebuild.at) }) : t('contentDelivery.frontends.rebuildFailed', { when: formatDate(frontend.lastRebuild.at) })"
        />
        <span v-else-if="!frontend.buildHookUrl" class="text-xs text-dimmed">{{ t('contentDelivery.frontends.noWebhook') }}</span>
        <UBadge
          v-if="frontend.previewPath"
          color="neutral"
          variant="subtle"
          size="sm"
          :label="t('contentDelivery.frontends.previews', { path: frontend.previewPath })"
        />
        <UBadge
          v-if="frontend.linksPath"
          color="neutral"
          variant="subtle"
          size="sm"
          :label="t('contentDelivery.frontends.links', { path: frontend.linksPath })"
        />
        <!-- What its builder reported (decision 0016 point 11.2): a purge waits for a build that worked. -->
        <UBadge
          v-if="frontend.lastBuild"
          :color="frontend.lastBuild.ok ? 'success' : 'error'"
          variant="subtle"
          size="sm"
          :title="frontend.lastBuild.error ?? undefined"
          :label="frontend.lastBuild.ok ? t('contentDelivery.frontends.built', { when: formatDate(frontend.lastBuild.at) }) : t('contentDelivery.frontends.buildFailed', { when: formatDate(frontend.lastBuild.at) })"
          data-testid="frontend-last-build"
        />
        <span v-else-if="frontend.buildHookUrl" class="text-xs text-dimmed">{{ t('contentDelivery.frontends.noReport') }}</span>
        <span v-if="frontend.lastRebuild && !frontend.lastRebuild.ok && frontend.lastRebuild.error" class="order-last basis-full text-xs text-error" data-testid="frontend-build-error">
          {{ serverMessage(frontend.lastRebuild.error) }}
        </span>
        <div v-if="can('settings.update')" class="ms-auto flex gap-1">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-pencil"
            :aria-label="t('contentDelivery.frontends.edit', { name: frontend.name })"
            :title="t('contentDelivery.frontends.edit', { name: frontend.name })"
            @click="open(frontend)"
          />
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-trash-2"
            :aria-label="t('contentDelivery.frontends.remove', { name: frontend.name })"
            :title="t('contentDelivery.frontends.remove', { name: frontend.name })"
            @click="remove(frontend)"
          />
        </div>
      </li>
    </ul>
    <p v-else class="text-sm text-muted">
      {{ t('contentDelivery.frontends.none') }}
    </p>

    <form v-if="editing" class="flex flex-col gap-3" @submit.prevent="save">
      <UFormField :label="t('contentDelivery.frontends.name')" name="name" required>
        <UInput v-model="form.name" class="w-full" />
      </UFormField>
      <UFormField :label="t('contentDelivery.frontends.address')" name="address" required>
        <UInput v-model="form.address" placeholder="https://app.example.com" class="w-full" />
      </UFormField>
      <UFormField
        :label="t('contentDelivery.frontends.webhook')"
        name="buildHookUrl"
        :help="t('contentDelivery.frontends.webhookHelp')"
        :error="webhookError"
      >
        <UInput v-model="form.buildHookUrl" class="w-full" />
      </UFormField>
      <UFormField
        :label="t('contentDelivery.frontends.previewPath')"
        name="previewPath"
        :help="t('contentDelivery.frontends.previewPathHelp')"
      >
        <UInput v-model="form.previewPath" placeholder="/preview" class="w-full" />
      </UFormField>
      <UFormField
        :label="t('contentDelivery.frontends.linksPath')"
        name="linksPath"
        :help="t('contentDelivery.frontends.linksPathHelp')"
      >
        <UInput v-model="form.linksPath" placeholder="/links" class="w-full" />
      </UFormField>
      <ChangedMeanwhileAlert v-if="changedMeanwhile" test-id="frontends-changed" @reload="reloadForm" />
      <div class="flex gap-2">
        <UButton type="submit" :label="t('common.actions.save')" :disabled="changedMeanwhile" />
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('common.actions.cancel')"
          @click="editing = null"
        />
      </div>
    </form>
    <UButton
      v-else-if="can('settings.update')"
      class="self-start"
      color="neutral"
      variant="outline"
      icon="i-lucide-plus"
      :label="t('contentDelivery.frontends.add')"
      @click="open('new')"
    />
  </UPageCard>
</template>
