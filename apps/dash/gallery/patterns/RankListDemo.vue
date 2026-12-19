<script setup lang="ts">
/** `RankList`: paths in mono with a long one, items with a detail line, and the empty state. */
const { t } = useI18n()
const pages = [
  { label: '/', value: 4210 },
  { label: '/pricing', value: 1880 },
  { label: '/blog/a-very-long-article-address-that-does-not-fit-on-a-phone-at-all', value: 920 },
  { label: '/contact', value: 310 },
  { label: '/imprint', value: 4 }
]
const campaigns = computed(() => [
  { key: 'a', label: t('gallery.patterns.rankList.autumn'), detail: 'newsletter / email', value: 640 },
  { key: 'b', label: t('gallery.patterns.rankList.launch'), detail: 'mastodon / social', value: 212 },
  { key: 'c', label: t('gallery.patterns.rankList.none'), detail: 'partner / referral', value: 18 }
])
</script>

<template>
  <div class="grid gap-6 lg:grid-cols-3">
    <div class="flex min-w-0 flex-col gap-2">
      <SectionLabel as="h4">
        {{ t('gallery.patterns.rankList.pages') }}
      </SectionLabel>
      <RankList :items="pages" mono />
    </div>
    <div class="flex min-w-0 flex-col gap-2">
      <SectionLabel as="h4">
        {{ t('gallery.patterns.rankList.campaigns') }}
      </SectionLabel>
      <RankList :items="campaigns" />
    </div>
    <div class="flex min-w-0 flex-col gap-2">
      <SectionLabel as="h4">
        {{ t('gallery.patterns.rankList.countries') }}
      </SectionLabel>
      <RankList :items="[]" :empty="t('gallery.patterns.rankList.empty')" />
    </div>
  </div>
</template>
