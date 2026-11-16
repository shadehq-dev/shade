<script setup lang="ts">
import type { ErasedPersonalData, PersonalData } from '../../shared/privacy'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'settings.update' })

/**
 * Personal data of one person (decision 0018): look up an email address, see what SHADE and its plugins keep, hand
 * it over as a JSON file, and delete what may be deleted when the person asks. Admins only.
 */
const { t, te } = useI18n()
const toast = useToast()
const confirm = useConfirm()
useSeoMeta({ title: () => t('privacy.title') })

const email = ref('')
const found = ref<PersonalData | null>(null)
const searching = ref(false)
const erasing = ref(false)
const label = (key: string) => (te(key) ? t(key) : key)

async function search() {
  if (!email.value.trim()) return
  searching.value = true
  try {
    found.value = await $fetch<PersonalData>('/api/privacy/find', { method: 'POST', body: { email: email.value } })
  } catch (error) {
    toast.add({ title: t('privacy.searchFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    searching.value = false
  }
}

/** The person's data as a file, in the browser: it never passes through another URL. */
function download() {
  if (!found.value) return
  const file = new Blob([JSON.stringify(found.value, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = `personal-data-${found.value.email.replace(/[^a-z0-9.@-]/gi, '_')}.json`
  link.click()
  URL.revokeObjectURL(link.href)
}

/*
 * Consent receipts (decision 0018 point 6): a visitor who was not signed in reads their receipt's reference in the
 * banner's settings; with it an admin finds what they chose, and deletes it when they ask. The banner's configurations
 * show what each choice was answering.
 */
// What the consent part's routes answer (`ConsentReceiptView`, `ConsentConfigurationView`): written out here, since
// consent stands on privacy and privacy may not import it back.
interface Receipt { choices: { key: string, granted: boolean }[], createdAt: string }
interface Configuration { id: string, categories: { key: string }[], liveFrom: string, liveTo: string | null }

const receiptId = ref('')
const receipts = ref<Receipt[] | null>(null)
const lookingUp = ref(false)
const { data: configurations } = useFetch<Configuration[]>('/api/consent/configurations', { default: () => [] })

async function findReceipts() {
  if (!receiptId.value.trim()) return
  lookingUp.value = true
  try {
    receipts.value = await $fetch<Receipt[]>('/api/consent/receipts/find', { method: 'POST', body: { receiptId: receiptId.value.trim() } })
  } catch (error) {
    receipts.value = null
    toast.add({ title: t('privacy.receipts.findFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    lookingUp.value = false
  }
}

async function eraseReceipts() {
  const ok = await confirm({ title: t('privacy.receipts.eraseTitle'), description: t('privacy.receipts.eraseDescription'), confirmLabel: t('privacy.erase.confirm'), danger: true })
  if (!ok) return
  try {
    const { deleted } = await $fetch<{ deleted: number }>('/api/consent/receipts/erase', { method: 'POST', body: { receiptId: receiptId.value.trim() } })
    toast.add({ title: t('privacy.receipts.erased', { count: deleted }, deleted), color: 'success' })
    receipts.value = []
  } catch (error) {
    toast.add({ title: t('privacy.erase.failed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const when = (iso: string) => new Date(iso).toLocaleString()

async function erase() {
  if (!found.value) return
  const ok = await confirm({
    title: t('privacy.erase.title', { email: found.value.email }),
    description: t('privacy.erase.description'),
    confirmLabel: t('privacy.erase.confirm'),
    danger: true
  })
  if (!ok) return
  erasing.value = true
  try {
    const result = await $fetch<ErasedPersonalData>('/api/privacy/erase', { method: 'POST', body: { email: found.value.email } })
    const deleted = Object.values(result.deleted).reduce((sum, count) => sum + count, 0)
    const kept = Object.values(result.kept).reduce((sum, count) => sum + count, 0)
    toast.add({ title: t('privacy.erase.done', { deleted }, deleted), description: kept ? t('privacy.erase.kept', { kept }, kept) : undefined, color: 'success' })
    await search()
  } catch (error) {
    toast.add({ title: t('privacy.erase.failed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    erasing.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="privacy" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <UDashboardNavbar :title="t('privacy.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <AdminPage width="narrow" :intro="t('privacy.intro')">
        <form class="flex gap-2" @submit.prevent="search">
          <UInput
            v-model="email"
            type="email"
            required
            :aria-label="t('privacy.email')"
            :placeholder="t('privacy.email')"
            class="flex-1"
          />
          <UButton type="submit" :label="t('privacy.search')" :loading="searching" />
        </form>

        <template v-if="found">
          <UEmpty v-if="!found.kinds.length" icon="i-lucide-search-x" :description="t('privacy.nothing', { email: found.email })" />
          <UPageCard v-else :title="found.email" variant="subtle">
            <ul class="flex flex-col gap-2">
              <li v-for="kind in found.kinds" :key="kind.key" class="flex flex-col">
                <span class="font-medium">{{ label(kind.label) }}: {{ kind.records.length }}</span>
                <span v-if="kind.keepReason" class="text-sm text-muted">{{ label(kind.keepReason) }}</span>
              </li>
            </ul>
            <div class="flex flex-wrap justify-end gap-2">
              <UButton
                color="neutral"
                variant="outline"
                icon="i-lucide-download"
                :label="t('privacy.download')"
                @click="download"
              />
              <UButton
                color="error"
                icon="i-lucide-trash-2"
                :label="t('privacy.erase.button')"
                :loading="erasing"
                :disabled="!found.kinds.some(kind => kind.erasable)"
                @click="erase"
              />
            </div>
          </UPageCard>
        </template>

        <section class="flex flex-col gap-3" aria-labelledby="privacy-receipts">
          <h2 id="privacy-receipts" class="text-lg font-semibold">
            {{ t('privacy.receipts.title') }}
          </h2>
          <p class="text-sm text-muted">
            {{ t('privacy.receipts.intro') }}
          </p>
          <form class="flex gap-2" @submit.prevent="findReceipts">
            <UInput
              v-model="receiptId"
              required
              :aria-label="t('privacy.receipts.id')"
              :placeholder="t('privacy.receipts.id')"
              class="flex-1"
            />
            <UButton type="submit" :label="t('privacy.receipts.search')" :loading="lookingUp" />
          </form>
          <template v-if="receipts">
            <UEmpty v-if="!receipts.length" icon="i-lucide-search-x" :description="t('privacy.receipts.none')" />
            <UPageCard v-else variant="subtle">
              <ul class="flex flex-col gap-2">
                <li v-for="(receipt, index) in receipts" :key="index" class="flex flex-col">
                  <span class="font-medium">{{ when(receipt.createdAt) }}</span>
                  <span class="text-sm">
                    {{ receipt.choices.map(choice => `${choice.key}: ${choice.granted ? t('privacy.receipts.allowed') : t('privacy.receipts.refused')}`).join(', ') }}
                  </span>
                </li>
              </ul>
              <div class="flex justify-end">
                <UButton
                  color="error"
                  icon="i-lucide-trash-2"
                  :label="t('privacy.receipts.erase')"
                  @click="eraseReceipts"
                />
              </div>
            </UPageCard>
          </template>
        </section>

        <section class="flex flex-col gap-3" aria-labelledby="privacy-configurations">
          <h2 id="privacy-configurations" class="text-lg font-semibold">
            {{ t('privacy.configurations.title') }}
          </h2>
          <p class="text-sm text-muted">
            {{ t('privacy.configurations.intro') }}
          </p>
          <UEmpty v-if="!configurations?.length" icon="i-lucide-shield-check" :description="t('privacy.configurations.none')" />
          <ul v-else class="flex flex-col gap-2">
            <li v-for="configuration in configurations" :key="configuration.id" class="flex flex-col rounded-md border border-default p-3">
              <span class="font-medium">
                {{ configuration.liveTo ? t('privacy.configurations.was', { from: when(configuration.liveFrom), to: when(configuration.liveTo) }) : t('privacy.configurations.live', { from: when(configuration.liveFrom) }) }}
              </span>
              <span class="text-sm">{{ configuration.categories.map(category => category.key).join(', ') }}</span>
              <details class="text-sm">
                <summary>{{ t('privacy.configurations.details') }}</summary>
                <pre class="overflow-x-auto whitespace-pre-wrap">{{ JSON.stringify(configuration, null, 2) }}</pre>
              </details>
            </li>
          </ul>
        </section>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
