<script setup lang="ts">
import type { Frontend } from '../../shared/frontends'

/**
 * Frontends besides this website (decision 0041): other sites showing SHADE's content. Their visitors may use forms,
 * page views and accounts, and each rebuild calls their deploy webhook. Saved on its own, not with the settings form.
 */
const { t, locale } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const can = useCan()

const { data: frontends, refresh } = await useFetch<Frontend[]>('/api/frontends', { default: () => [] })

const editing = ref<Frontend | 'new' | null>(null)
const form = reactive({ name: '', address: '', deployWebhookUrl: '' })
function open(frontend: Frontend | 'new') {
  editing.value = frontend
  Object.assign(form, frontend === 'new'
    ? { name: '', address: '', deployWebhookUrl: '' }
    : { name: frontend.name, address: frontend.origin, deployWebhookUrl: frontend.deployWebhookUrl ?? '' })
}

async function save() {
  const body = { name: form.name, address: form.address, deployWebhookUrl: form.deployWebhookUrl.trim() || null }
  const target = editing.value
  try {
    if (target === 'new') await $fetch('/api/frontends', { method: 'POST', body })
    else if (target) await $fetch(`/api/frontends/${target.id}`, { method: 'PUT', body })
    editing.value = null
    await refresh()
    toast.add({ title: t('publishing.frontends.saved'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('publishing.frontends.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

async function remove(frontend: Frontend) {
  const ok = await confirm({ title: t('publishing.frontends.removeTitle', { name: frontend.name }), description: t('publishing.frontends.removeDescription'), confirmLabel: t('common.actions.delete'), danger: true })
  if (!ok) return
  await $fetch(`/api/frontends/${frontend.id}`, { method: 'DELETE' })
  await refresh()
}

const when = (iso: string) => new Date(iso).toLocaleString(locale.value)
</script>

<template>
  <UPageCard
    :title="t('publishing.frontends.title')"
    :description="t('publishing.frontends.description')"
    variant="subtle"
    data-testid="frontends"
  >
    <ul v-if="frontends.length" class="flex flex-col divide-y divide-default text-sm">
      <li v-for="frontend in frontends" :key="frontend.id" class="flex flex-wrap items-center gap-2 py-2">
        <span class="font-medium text-highlighted">{{ frontend.name }}</span>
        <span class="text-muted">{{ frontend.origin }}</span>
        <UBadge
          v-if="frontend.lastDeploy"
          :color="frontend.lastDeploy.ok ? 'success' : 'error'"
          variant="subtle"
          size="sm"
          :title="frontend.lastDeploy.error ?? undefined"
          :label="frontend.lastDeploy.ok ? t('publishing.frontends.deployed', { when: when(frontend.lastDeploy.at) }) : t('publishing.frontends.deployFailed', { when: when(frontend.lastDeploy.at) })"
        />
        <span v-else-if="!frontend.deployWebhookUrl" class="text-xs text-dimmed">{{ t('publishing.frontends.noWebhook') }}</span>
        <div v-if="can('settings.update')" class="ms-auto flex gap-1">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-pencil"
            :aria-label="t('publishing.frontends.edit', { name: frontend.name })"
            @click="open(frontend)"
          />
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-trash-2"
            :aria-label="t('publishing.frontends.remove', { name: frontend.name })"
            @click="remove(frontend)"
          />
        </div>
      </li>
    </ul>
    <p v-else class="text-sm text-muted">
      {{ t('publishing.frontends.none') }}
    </p>

    <form v-if="editing" class="flex flex-col gap-3" @submit.prevent="save">
      <UFormField :label="t('publishing.frontends.name')" name="name" required>
        <UInput v-model="form.name" class="w-full" />
      </UFormField>
      <UFormField :label="t('publishing.frontends.address')" name="address" required>
        <UInput v-model="form.address" placeholder="https://app.example.com" class="w-full" />
      </UFormField>
      <UFormField :label="t('publishing.frontends.webhook')" name="deployWebhookUrl" :help="t('publishing.frontends.webhookHelp')">
        <UInput v-model="form.deployWebhookUrl" class="w-full" />
      </UFormField>
      <div class="flex gap-2">
        <UButton type="submit" :label="t('common.actions.save')" />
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
      :label="t('publishing.frontends.add')"
      @click="open('new')"
    />
  </UPageCard>
</template>
