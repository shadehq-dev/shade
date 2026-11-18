<script setup lang="ts">
/** `StatCard`s in a `StatRow`: up, down, the same, new after none, without a period before, a text value with help. */
const { t } = useI18n()
const compared = computed(() => t('gallery.patterns.statCard.compared'))
</script>

<template>
  <div class="flex flex-col gap-6">
    <StatRow>
      <StatCard
        :label="t('gallery.patterns.statCard.views')"
        :value="12840"
        :previous="10700"
        :compared="compared"
      />
      <StatCard
        :label="t('gallery.patterns.statCard.visitors')"
        :value="3120"
        :previous="3466"
        :compared="compared"
      />
      <StatCard
        :label="t('gallery.patterns.statCard.orders')"
        :value="48"
        :previous="48"
        :compared="compared"
      />
      <StatCard
        :label="t('gallery.patterns.statCard.goals')"
        :value="7"
        :previous="0"
        :compared="compared"
      />
    </StatRow>
    <StatRow :columns="2">
      <StatCard :label="t('gallery.patterns.statCard.views')" :value="1234567" />
      <StatCard :label="t('gallery.patterns.statCard.revenue')" value="€ 4.210,50" :help="t('gallery.patterns.statCard.help')" />
    </StatRow>
  </div>
</template>
