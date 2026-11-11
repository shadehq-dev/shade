<script setup lang="ts">
import type { FieldOf } from '../../descriptor'
import { toCents, toEuros } from '../shared'

/** An amount in euros, kept as cents: the input shows and takes euros in the admin's language ("12,50"). */
const props = defineProps<{ field: FieldOf<'money'> }>()
const model = defineModel<number | null>()
const { locale } = useI18n()

const euros = computed({
  get: () => toEuros(model.value) ?? undefined,
  set: (value: number | null | undefined) => {
    model.value = toCents(value)
  }
})
</script>

<template>
  <UInputNumber
    v-model="euros"
    :min="toEuros(props.field.min) ?? undefined"
    :max="toEuros(props.field.max) ?? undefined"
    :step="0.01"
    :locale="locale === 'en' ? 'en-GB' : locale"
    :format-options="{ style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }"
    class="w-full"
    data-testid="field-money"
  />
</template>
