<script setup lang="ts">
/**
 * An outside service the instance connects to (an admin pattern, decision 0012 point 16): a newsletter's Brevo, a
 * shop's Sendcloud. Its `name` and `icon`, connected or not (a dot and the word), the `account` it is connected as, the
 * data it `receives` (said before connecting, so nobody connects blind), and Connect or Disconnect, which the screen
 * handles (`connect`, `disconnect`; `busy` while it works). `description` says what the connection is for; the default
 * slot adds what else the screen needs (a setting, a last sync).
 */
const props = withDefaults(defineProps<{
  name: string
  connected: boolean
  icon?: string
  description?: string
  account?: string
  receives?: string[]
  busy?: boolean
  disabled?: boolean
}>(), { icon: 'i-lucide-plug', description: undefined, account: undefined, receives: () => [], busy: false, disabled: false })
const emit = defineEmits<{ connect: [], disconnect: [] }>()
const { t } = useI18n()
const id = useId()
</script>

<template>
  <UCard :ui="{ body: 'flex flex-col gap-4 p-4 sm:p-5' }" role="group" :aria-labelledby="`${id}-name`">
    <div class="flex items-start gap-3">
      <UIcon :name="icon" class="mt-0.5 size-5 shrink-0 text-muted" aria-hidden="true" />
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <h3 :id="`${id}-name`" class="font-semibold text-highlighted">
          {{ name }}
        </h3>
        <p v-if="description" class="text-sm text-muted">
          {{ description }}
        </p>
      </div>
      <span class="inline-flex shrink-0 items-center gap-1.5 text-sm" data-slot="status">
        <span class="size-2 rounded-full border" :class="connected ? 'border-success bg-success' : 'border-(--ui-text-dimmed)'" aria-hidden="true" />
        {{ connected ? t('common.patterns.connection.connected') : t('common.patterns.connection.notConnected') }}
      </span>
    </div>
    <dl v-if="(connected && account) || receives.length" class="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      <template v-if="connected && account">
        <dt class="text-muted">
          {{ t('common.patterns.connection.account') }}
        </dt>
        <dd class="min-w-0 truncate font-mono" :title="account">
          {{ account }}
        </dd>
      </template>
      <template v-if="receives.length">
        <dt class="text-muted">
          {{ t('common.patterns.connection.receives') }}
        </dt>
        <dd>
          {{ receives.join(', ') }}
        </dd>
      </template>
    </dl>
    <slot />
    <div class="flex flex-wrap gap-2">
      <UButton
        v-if="!connected"
        icon="i-lucide-plug"
        :label="t('common.patterns.connection.connect', { name: props.name })"
        :loading="busy"
        :disabled="disabled"
        @click="emit('connect')"
      />
      <UButton
        v-else
        color="neutral"
        variant="outline"
        icon="i-lucide-unplug"
        :label="t('common.patterns.connection.disconnect', { name: props.name })"
        :loading="busy"
        :disabled="disabled"
        @click="emit('disconnect')"
      />
    </div>
  </UCard>
</template>
