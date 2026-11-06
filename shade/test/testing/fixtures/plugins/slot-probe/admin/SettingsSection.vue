<script setup lang="ts">
/**
 * The probe's settings section, built from the admin host's field components. It saves through core's plugin
 * settings route, and checks the connection through a route of its own: both only admins may call (decision 0009).
 */
const props = defineProps<{ plugin: string }>()
const { t } = useI18n()
const toast = useToast()
const fields = [{ kind: 'text' as const, name: 'greeting', label: 'Greeting', maxLength: 80 }]
const values = ref<Record<string, unknown>>({})
const plugins = await $fetch<{ name: string, settings: { values: Record<string, unknown> } | null }[]>('/api/plugins/catalog')
values.value = { ...plugins.find(plugin => plugin.name === props.plugin)?.settings?.values }

async function save() {
  await $fetch(`/api/plugins/catalog/${props.plugin}/settings`, { method: 'PUT', body: { values: values.value } })
  toast.add({ title: t('slotProbe.settings.saved'), color: 'success' })
}

async function check() {
  await $fetch(`/api/plugins/${props.plugin}/check`, { method: 'POST' })
  toast.add({ title: t('slotProbe.settings.checked'), color: 'success' })
}
</script>

<template>
  <div class="flex flex-col gap-4" data-testid="slot-probe-settings">
    <form class="flex flex-col gap-4" @submit.prevent="save">
      <FieldForm v-model="values" :fields="fields" />
      <div class="flex flex-wrap gap-2">
        <UButton type="submit" class="w-fit" :label="t('slotProbe.settings.save')" />
        <UButton
          color="neutral"
          variant="outline"
          class="w-fit"
          :label="t('slotProbe.settings.check')"
          @click="check"
        />
      </div>
    </form>
  </div>
</template>
