<script setup lang="ts">
/** `ConnectionCard`: connected with its account and a line of its own, and not connected yet; Connect works for show. */
const { t } = useI18n()
const sendcloud = ref(false)
const busy = ref(false)
function connect() {
  busy.value = true
  setTimeout(() => {
    busy.value = false
    sendcloud.value = true
  }, 600)
}
</script>

<template>
  <div class="grid gap-4 lg:grid-cols-2">
    <ConnectionCard
      :name="t('gallery.patterns.connectionCard.brevo')"
      icon="i-lucide-mail"
      :description="t('gallery.patterns.connectionCard.brevoDescription')"
      connected
      account="news@example.org"
      :receives="[t('gallery.patterns.connectionCard.receives1'), t('gallery.patterns.connectionCard.receives2')]"
    >
      <p class="text-xs text-muted">
        {{ t('gallery.patterns.connectionCard.lastSync') }}
      </p>
    </ConnectionCard>
    <ConnectionCard
      :name="t('gallery.patterns.connectionCard.sendcloud')"
      icon="i-lucide-package"
      :description="t('gallery.patterns.connectionCard.sendcloudDescription')"
      :connected="sendcloud"
      account="shop-42"
      :receives="[t('gallery.patterns.connectionCard.receives3'), t('gallery.patterns.connectionCard.receives4')]"
      :busy="busy"
      @connect="connect"
      @disconnect="sendcloud = false"
    />
  </div>
</template>
