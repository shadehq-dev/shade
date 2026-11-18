<script setup lang="ts">
/**
 * A value to copy (an admin pattern, decision 0009 point 16): a script tag, a key, a DSN, in mono, with a Copy button.
 * `label` names the value and its buttons, as a group, for assistive technology ("Script tag"). `masked` hides it behind dots until "Show" is
 * pressed; Copy copies the value either way. A refused copy (no permission, an http address) says so, and the value
 * stays there to select by hand: `failedText` says what to select ("select the script tag and copy it yourself").
 */
const props = withDefaults(defineProps<{ value: string, label: string, masked?: boolean, failedText?: string }>(), {
  masked: false,
  failedText: undefined
})
const { t } = useI18n()
const toast = useToast()

const revealed = ref(false)
const hidden = computed(() => props.masked && !revealed.value)
const copied = ref(false)
let reset: ReturnType<typeof setTimeout> | undefined

async function copy() {
  try {
    await navigator.clipboard.writeText(props.value)
  } catch {
    toast.add({ title: props.failedText ?? t('common.patterns.copy.failed'), color: 'error' })
    return
  }
  copied.value = true
  clearTimeout(reset)
  reset = setTimeout(() => (copied.value = false), 2000)
  toast.add({ title: t('common.patterns.copy.copied'), color: 'success' })
}
onBeforeUnmount(() => clearTimeout(reset))
</script>

<template>
  <div class="flex min-w-0 items-center gap-2" role="group" :aria-label="label">
    <code
      class="min-w-0 flex-1 truncate rounded-lg bg-elevated px-2 py-1 font-mono text-xs"
      :title="hidden ? undefined : value"
    >{{ hidden ? '•'.repeat(Math.min(24, Math.max(8, value.length))) : value }}</code>
    <UButton
      v-if="masked"
      color="neutral"
      variant="ghost"
      size="sm"
      :icon="revealed ? 'i-lucide-eye-off' : 'i-lucide-eye'"
      :aria-label="revealed ? t('common.patterns.copy.hide', { label }) : t('common.patterns.copy.show', { label })"
      :title="revealed ? t('common.patterns.copy.hide', { label }) : t('common.patterns.copy.show', { label })"
      :aria-pressed="revealed"
      @click="revealed = !revealed"
    />
    <UButton
      color="neutral"
      variant="outline"
      size="sm"
      :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
      :label="t('common.patterns.copy.copy')"
      @click="copy"
    />
  </div>
</template>
