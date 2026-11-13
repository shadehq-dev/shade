<script setup lang="ts">
import type { OutsideService } from '../../shared/health'

/**
 * The outside services SHADE has stopped calling for a while (decision 0019 point 13.10), beside the features' health on
 * the Plugins page: each breaker that is not closed, with who calls it, the host, since when, the next try and the last
 * failure. A breaker closes by itself; "Try now" (`features.manage`) lets the next call through at once. Nothing here
 * makes a feature or a plugin unhealthy. Shows nothing while every service answers. Its data comes from the Plugins page
 * (`GET /api/outside-services`, refreshed with the health).
 */
const props = defineProps<{ services: OutsideService[] }>()
const emit = defineEmits<{ changed: [services: OutsideService[]] }>()

const { t, te } = useI18n()
const can = useCan()
const toast = useToast()
const busy = ref<string | null>(null)

/** Core's callers by their admin name; a plugin by its name. */
const ownerOf = (service: OutsideService) => service.owner.startsWith('plugin:')
  ? t('pluginManager.outsideServices.plugin', { name: service.owner.slice('plugin:'.length) })
  : te(`pluginManager.outsideServices.owners.${service.owner}`) ? t(`pluginManager.outsideServices.owners.${service.owner}`) : service.owner

async function tryNow(service: OutsideService) {
  busy.value = service.key
  try {
    const services = await $fetch<OutsideService[]>('/api/outside-services/retry', { method: 'POST', body: { key: service.key } })
    toast.add({ title: t('pluginManager.outsideServices.retried', { host: service.host }), color: 'success' })
    emit('changed', services)
  } catch (error) {
    toast.add({ title: t('pluginManager.outsideServices.retryFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = null
  }
}

const sorted = computed(() => [...props.services].sort((a, b) => a.since.localeCompare(b.since)))
</script>

<template>
  <UCard v-if="services.length" data-testid="outside-services">
    <div class="flex flex-col gap-3 text-sm">
      <div class="flex items-center gap-2">
        <h2 class="font-semibold text-highlighted">
          {{ t('pluginManager.outsideServices.title') }}
        </h2>
        <UBadge
          :label="t('pluginManager.outsideServices.waiting')"
          color="warning"
          variant="subtle"
          size="sm"
        />
      </div>
      <p class="text-muted">
        {{ t('pluginManager.outsideServices.intro') }}
      </p>
      <ul class="flex flex-col divide-y divide-default">
        <li
          v-for="service in sorted"
          :key="service.key"
          class="flex flex-wrap items-center justify-between gap-2 py-2"
          :data-testid="`outside-service-${service.key}`"
        >
          <div class="flex flex-col gap-0.5">
            <span>
              <span class="font-medium text-highlighted">{{ ownerOf(service) }}</span>:
              <span class="font-mono">{{ service.host }}</span>
            </span>
            <span class="text-muted">
              {{ service.state === 'open'
                ? t('pluginManager.outsideServices.open', { since: formatDate(service.since), next: formatDate(service.retryAt) })
                : t('pluginManager.outsideServices.trying', { since: formatDate(service.since) }) }}
              <template v-if="service.lastFailure">
                {{ t('pluginManager.outsideServices.lastFailure', { failure: service.lastFailure }) }}
              </template>
            </span>
          </div>
          <UButton
            v-if="can('features.manage') && service.state === 'open'"
            :label="t('pluginManager.outsideServices.tryNow')"
            :aria-label="t('pluginManager.outsideServices.tryNowFor', { host: service.host })"
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="outline"
            size="sm"
            :loading="busy === service.key"
            @click="tryNow(service)"
          />
        </li>
      </ul>
    </div>
  </UCard>
</template>
