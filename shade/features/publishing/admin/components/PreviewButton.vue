<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { PreviewFrontend, PreviewLinkResult, PreviewShare } from '../../shared/previews'

/**
 * Core previews (C14): *Preview* opens a 10-minute link to a frontend's preview route in a new tab (pending changes are
 * saved first, so it shows what was typed), on the one frontend with a preview route or the one chosen. *Share a
 * preview link…* makes a link of 1, 3 or 7 days for someone outside the team, lists the share links made, and revokes
 * one. Shown only while a frontend has a preview route (Settings, Other frontends).
 * - `target`: an entry (`collection`, `id`, and the language being edited) or a release (`release`).
 * - `save`: saves pending changes first; false stops.
 */
const props = defineProps<{
  target: { collection: string, id: string, locale?: string | null } | { release: string }
  save?: () => Promise<boolean>
}>()

const { t } = useI18n()
const toast = useToast()
const confirm = useConfirm()

const { data: frontends } = await useFetch<PreviewFrontend[]>('/api/previews/frontends', { key: 'preview-frontends', default: () => [] })

const base = computed(() => ('release' in props.target ? `/api/releases/${props.target.release}` : `/api/collections/${props.target.collection}/${props.target.id}`))
const locale = computed(() => ('release' in props.target ? undefined : props.target.locale ?? undefined))

/** Makes a link; a share's with its hours. */
async function make(frontendId: string, shareHours?: number): Promise<PreviewLinkResult> {
  return $fetch<PreviewLinkResult>(`${base.value}/preview` as string, { method: 'POST', body: { frontendId, ...(locale.value ? { locale: locale.value } : {}), ...(shareHours ? { shareHours } : {}) } })
}

/**
 * Opens the preview in a new tab: the tab is opened at the click (a browser lets only a click open one) and sent to
 * the link once it is made, without a way back to this window.
 */
async function open(frontendId: string) {
  const tab = window.open('', '_blank')
  try {
    if (props.save && !(await props.save())) {
      tab?.close()
      return
    }
    const link = await make(frontendId)
    if (tab) {
      tab.opener = null
      tab.location.href = link.url
    } else {
      window.open(link.url, '_blank', 'noopener')
    }
  } catch (error) {
    tab?.close()
    toast.add({ title: t('publishing.previews.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const items = computed<DropdownMenuItem[][]>(() => [
  frontends.value.map(frontend => ({ label: t('publishing.previews.openOn', { name: frontend.name }), icon: 'i-lucide-external-link', onSelect: () => open(frontend.id) })),
  [{ label: t('publishing.previews.share'), icon: 'i-lucide-share-2', onSelect: () => { sharing.value = true } }]
])

// ─── share links ───
const sharing = ref(false)
const frontendId = ref('')
const hours = ref(72)
const durations = computed(() => [
  { label: t('publishing.previews.day'), value: 24 },
  { label: t('publishing.previews.days', { count: 3 }), value: 72 },
  { label: t('publishing.previews.days', { count: 7 }), value: 168 }
])
const made = ref<string | null>(null)
const shares = ref<PreviewShare[]>([])
const loadShares = async () => {
  shares.value = await $fetch<PreviewShare[]>(`${base.value}/preview-shares` as string).catch(() => [])
}
watch(sharing, async (value) => {
  if (!value) return
  made.value = null
  frontendId.value = frontends.value[0]?.id ?? ''
  await loadShares()
})

const { busy, run: share } = useApiAction(async () => {
  if (props.save && !(await props.save())) return
  made.value = (await make(frontendId.value, hours.value)).url
  await loadShares()
}, { failed: 'publishing.previews.failed' })

async function copy() {
  if (!made.value) return
  await navigator.clipboard.writeText(made.value)
  toast.add({ title: t('publishing.previews.copied'), color: 'success' })
}

async function revoke(id: string) {
  const ok = await confirm({ title: t('publishing.previews.revokeTitle'), description: t('publishing.previews.revokeDescription'), confirmLabel: t('publishing.previews.revoke'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/previews/shares/${id}` as string, { method: 'DELETE' })
    toast.add({ title: t('publishing.previews.revokedDone'), color: 'success' })
    await loadShares()
  } catch (error) {
    toast.add({ title: t('publishing.previews.revokeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
</script>

<template>
  <template v-if="frontends.length">
    <UDropdownMenu :items="items" :content="{ align: 'end' }">
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-lucide-eye"
        :aria-label="t('publishing.previews.preview')"
        :title="t('publishing.previews.preview')"
        data-testid="preview-button"
      />
    </UDropdownMenu>

    <UModal v-model:open="sharing" :title="t('publishing.previews.shareTitle')" :description="t('publishing.previews.shareHelp')">
      <template #body>
        <div class="flex flex-col gap-4 text-sm" data-testid="preview-share">
          <form class="flex flex-col gap-3" @submit.prevent="share()">
            <UFormField v-if="frontends.length > 1" :label="t('publishing.previews.frontend')" name="frontend">
              <USelect v-model="frontendId" :items="frontends.map(frontend => ({ label: frontend.name, value: frontend.id }))" class="w-full" />
            </UFormField>
            <UFormField :label="t('publishing.previews.lasts')" name="hours">
              <USelect v-model="hours" :items="durations" class="w-full" />
            </UFormField>
            <UButton
              type="submit"
              class="self-start"
              :loading="busy"
              :label="t('publishing.previews.create')"
            />
          </form>
          <UFormField v-if="made" :label="t('publishing.previews.link')" name="link">
            <div class="flex gap-2">
              <UInput
                :model-value="made"
                readonly
                class="w-full"
                data-testid="preview-share-link"
              />
              <UButton
                color="neutral"
                variant="outline"
                icon="i-lucide-copy"
                :aria-label="t('publishing.previews.copy')"
                :title="t('publishing.previews.copy')"
                @click="copy"
              />
            </div>
          </UFormField>
          <section class="flex flex-col gap-2">
            <h3 class="font-medium">
              {{ t('publishing.previews.shares') }}
            </h3>
            <p v-if="!shares.length" class="text-muted">
              {{ t('publishing.previews.noShares') }}
            </p>
            <div
              v-for="item in shares"
              :key="item.id"
              class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-default py-2"
              data-testid="preview-share-row"
            >
              <span class="min-w-0 flex-1">
                {{ item.frontend }}
                <span class="block text-xs text-muted">{{ t('publishing.previews.sharedBy', { name: item.createdBy ?? '—', when: formatDate(item.createdAt) }) }}</span>
              </span>
              <UBadge
                v-if="item.revokedAt"
                color="neutral"
                variant="subtle"
                :label="t('publishing.previews.revoked')"
              />
              <template v-else>
                <span class="text-xs text-muted">{{ t('publishing.previews.expires', { when: formatDate(item.expiresAt) }) }}</span>
                <UButton
                  color="error"
                  variant="ghost"
                  size="sm"
                  :label="t('publishing.previews.revoke')"
                  @click="revoke(item.id)"
                />
              </template>
            </div>
          </section>
        </div>
      </template>
    </UModal>
  </template>
</template>
