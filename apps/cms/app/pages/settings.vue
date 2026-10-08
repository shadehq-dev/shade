<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { DEFAULT_SETTINGS, SiteSettings } from '@shadecms/shade/schema'

useSeoMeta({ title: 'Settings' })

const can = useCan()
const readonly = computed(() => !can('settings.update'))
const toast = useToast()
const form = useTemplateRef('form')

const { data: saved, refresh } = await useFetch<SiteSettings>('/api/settings', { default: () => structuredClone(DEFAULT_SETTINGS) })
const state = reactive<SiteSettings>(structuredClone(toRaw(saved.value)))
watch(saved, value => Object.assign(state, structuredClone(toRaw(value))))

/** The webhook URL is a secret: shown masked once saved, until the user chooses to replace it. */
const editingWebhook = ref(false)
const maskedWebhook = computed(() => {
  const url = saved.value.deployWebhookUrl
  if (!url) return ''
  try {
    return `${new URL(url).origin}/••••••••`
  } catch {
    return '••••••••'
  }
})

const saving = ref(false)

/** Only the top-level keys that differ from what was loaded. */
function changes(next: SiteSettings): Partial<SiteSettings> {
  const out: Partial<SiteSettings> = {}
  for (const key of Object.keys(next) as (keyof SiteSettings)[]) {
    if (JSON.stringify(next[key]) !== JSON.stringify(saved.value[key])) (out as Record<string, unknown>)[key] = next[key]
  }
  return out
}

async function onSubmit(event: FormSubmitEvent<SiteSettings>) {
  const patch = changes(event.data)
  if (!Object.keys(patch).length) {
    toast.add({ title: 'Nothing changed' })
    return
  }
  saving.value = true
  try {
    await $fetch('/api/settings', { method: 'PATCH', body: patch })
    await refresh()
    editingWebhook.value = false
    toast.add({
      title: 'Settings saved',
      description: Object.keys(patch).some(key => key !== 'deployWebhookUrl') ? 'The site will rebuild.' : undefined,
      color: 'success'
    })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: 'Could not save the settings', description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="settings" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <UDashboardNavbar title="Settings">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="!readonly"
            form="settings"
            type="submit"
            label="Save"
            :loading="saving"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UForm
        id="settings"
        ref="form"
        :disabled="readonly"
        :schema="SiteSettings"
        :state="state"
        class="mx-auto flex w-full flex-col gap-6 lg:max-w-2xl"
        @submit="onSubmit"
      >
        <UPageCard title="Site" variant="subtle">
          <UFormField label="Site name" name="siteName" required>
            <UInput v-model="state.siteName" class="w-full" />
          </UFormField>
          <UFormField
            label="Site URL"
            name="siteUrl"
            help="Public URL of the website, without trailing slash."
            required
          >
            <UInput v-model="state.siteUrl" type="url" class="w-full" />
          </UFormField>
          <UFormField label="Language" name="locale" help="e.g. en, nl-NL">
            <UInput v-model="state.locale" class="w-full" />
          </UFormField>
        </UPageCard>

        <UPageCard title="Default SEO" variant="subtle">
          <UFormField label="Title template" name="defaultSeo.titleTemplate" help="%s is replaced by the page title.">
            <UInput v-model="state.defaultSeo.titleTemplate" class="w-full" />
          </UFormField>
          <UFormField label="Default description" name="defaultSeo.description">
            <UTextarea v-model="state.defaultSeo.description" :rows="3" class="w-full" />
          </UFormField>
          <UFormField label="Default social image" name="defaultSeo.image">
            <FieldImage
              v-model="state.defaultSeo.image"
              :field="{ kind: 'image', name: 'image', label: 'Default social image', aspectRatio: '1200/630' }"
            />
          </UFormField>
        </UPageCard>

        <UPageCard title="Deployment" description="Called after publishing to rebuild the site." variant="subtle">
          <UFormField label="Deploy webhook URL" name="deployWebhookUrl">
            <div v-if="saved.deployWebhookUrl && !editingWebhook" class="flex items-center gap-2">
              <UInput :model-value="maskedWebhook" readonly class="w-full font-mono" />
              <UButton
                v-if="!readonly"
                color="neutral"
                variant="outline"
                label="Replace"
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
    </template>
  </UDashboardPanel>
</template>
