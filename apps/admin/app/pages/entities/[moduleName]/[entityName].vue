<script setup lang="ts">
import type { Action, EntityDescriptor } from '@shadestack/core/schema'

/**
 * The generated list of one record entity (RS5e): `/entities/<module>/<entity>` mounts EntityList — the one line a
 * module's page writes (`<EntityList module="…" entity="…" />`) — under the admin's top bar. The entity's read
 * permission is the screen's: the descriptor says which action it is, and the page refuses what it may not read.
 */
const { t } = useI18n()
const route = useRoute()
const moduleName = computed(() => String(route.params.moduleName))
const entityName = computed(() => String(route.params.entityName))

const { data: descriptor, error } = await useFetch<EntityDescriptor>(() => `/api/${moduleName.value}/${entityName.value}/descriptor`)
// The descriptor's actions are declared client-side as they arrive, so useCan knows the entity's read action.
watch(descriptor, (value) => {
  if (value) registerEntityPermissions(value)
}, { immediate: true })
const label = useLabel()
const can = useCan()
const title = computed(() => (descriptor.value ? label(descriptor.value.labels.plural) : t('common.entities.notFound')))
useSeoMeta({ title: () => title.value })
const allowed = computed(() => !!descriptor.value && can(descriptor.value.permissions.read as Action))
</script>

<template>
  <UDashboardPanel id="entity">
    <template #header>
      <AdminTopBar :title="title" />
    </template>
    <template #body>
      <AdminPage>
        <ListError v-if="error" :error="error" />
        <UAlert
          v-else-if="descriptor && !allowed"
          role="alert"
          color="warning"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :title="t('common.list.noAccess')"
        />
        <EntityList v-else-if="descriptor" :module="moduleName" :entity="entityName" />
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
