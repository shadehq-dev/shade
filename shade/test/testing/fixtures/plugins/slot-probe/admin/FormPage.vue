<script setup lang="ts">
/**
 * A plugin page whose form is built from the admin host's field components (FieldForm, decision 0012): the field
 * editors, labels and the server's messages next to their fields, as on SHADE's own screens. It also checks the
 * package's stylesheet reaches a plugin page (the layout's PluginScope, by the route's `meta.plugin`) and a modal it
 * opens with `useOverlay().create(…)` (the host's `useOverlay`, decision 0012): `hidden md:block` in both.
 */
import ProbeOverlay from './ProbeOverlay.vue'

const { t } = useI18n()
const overlay = useOverlay().create(ProbeOverlay)
useSeoMeta({ title: () => t('slotProbe.form.title') })
const fields = computed(() => [
  { kind: 'text' as const, name: 'name', label: t('slotProbe.form.name'), required: true, maxLength: 80 },
  { kind: 'select' as const, name: 'colour', label: t('slotProbe.form.colour'), options: [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }] },
  { kind: 'toggle' as const, name: 'loud', label: t('slotProbe.form.loud') }
])
const values = ref<Record<string, unknown>>({ name: '', colour: 'red', loud: false })
const issues = ref<{ path: string, message: string }[]>([])
const answer = ref('')

async function send() {
  issues.value = []
  answer.value = ''
  try {
    answer.value = (await $fetch<{ echo: string }>('/api/plugins/slot-probe/echo', { method: 'POST', body: values.value })).echo
  } catch (error) {
    issues.value = [...(apiErrorOf(error)?.issues ?? [])]
  }
}
</script>

<template>
  <UDashboardPanel id="slot-probe-form">
    <template #header>
      <UDashboardNavbar :title="t('slotProbe.form.title')" />
    </template>
    <template #body>
      <form class="mx-auto flex w-full max-w-2xl flex-col gap-4" data-testid="slot-probe-form" @submit.prevent="send">
        <p class="hidden md:block" data-testid="slot-probe-page-wide">
          {{ t('slotProbe.form.wide') }}
        </p>
        <FieldForm v-model="values" :fields="fields" :issues="issues" />
        <div class="flex gap-2">
          <UButton type="submit" class="w-fit" :label="t('slotProbe.form.send')" />
          <UButton
            color="neutral"
            variant="outline"
            class="w-fit"
            :label="t('slotProbe.form.openOverlay')"
            @click="overlay.open()"
          />
        </div>
        <p v-if="answer" data-testid="slot-probe-answer">
          {{ answer }}
        </p>
      </form>
    </template>
  </UDashboardPanel>
</template>
