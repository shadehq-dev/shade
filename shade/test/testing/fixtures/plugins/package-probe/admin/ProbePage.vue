<script setup lang="ts">
/**
 * The probe's admin page, compiled into its package and loaded by the admin at runtime: the admin's Vue, Nuxt UI
 * components and composables, the package's own texts, Tailwind classes and scoped style.
 */
import ProbeAnswer from './ProbeAnswer.vue'

const { t } = useI18n()
const toast = useToast()
useSeoMeta({ title: () => t('devProbe.title') })
const { data } = await useFetch<{ hello: string }>('/api/v1/account/dev-probe/hello')
const pings = ref(0)

function ping() {
  pings.value++
  toast.add({ title: `Pong ${pings.value}` })
}
</script>

<template>
  <UDashboardPanel id="dev-probe">
    <template #header>
      <UDashboardNavbar :title="t('devProbe.title')" />
    </template>
    <template #body>
      <div class="probe-box flex flex-col gap-3 p-4 text-pink-700" data-testid="dev-probe-page">
        <ProbeAnswer :text="t('devProbe.answer', { hello: data?.hello ?? '' })" />
        <UButton :label="t('devProbe.ping')" data-testid="dev-probe-ping" @click="ping" />
        <p class="text-muted" data-testid="dev-probe-pings">
          {{ pings }}
        </p>
      </div>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.probe-box {
  border-style: dashed;
}
</style>
