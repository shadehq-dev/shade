<script setup lang="ts">
/**
 * A plugin page whose form is built from the admin host's field components (FieldForm, decision 0056): the field
 * editors, labels and the server's messages next to their fields, as on SHADE's own screens.
 */
const { t } = useI18n()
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
        <FieldForm v-model="values" :fields="fields" :issues="issues" />
        <UButton type="submit" class="w-fit" :label="t('slotProbe.form.send')" />
        <p v-if="answer" data-testid="slot-probe-answer">
          {{ answer }}
        </p>
      </form>
    </template>
  </UDashboardPanel>
</template>
