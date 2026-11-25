<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import { COUNTRIES, countryName, formatAddress } from '../../shared/index'
import type { Location } from '../../shared/index'

/**
 * Locations (decision 0055 point 7.3): the places of the business, each with its address. One is the main location,
 * the business's own address, which plugins use (a shop's invoices name it as the seller). The team reads them
 * (`settings.read`); admins add, change and remove them (`settings.update`).
 */

definePageMeta({ can: 'settings.read' })
const { t, locale } = useI18n()
useSeoMeta({ title: () => t('locations.title') })
const can = useCan()
const canChange = computed(() => can('settings.update'))

const UBadge = resolveComponent('UBadge')
const UButton = resolveComponent('UButton')
const toast = useToast()
const confirm = useConfirm()

const { data: locations, error, refresh } = await useFetch<Location[]>('/api/locations', { default: () => [] })

const countries = computed(() => COUNTRIES.map((code): { value: string, label: string } => ({ value: code, label: countryName(code, locale.value) }))
  .sort((a, b) => a.label.localeCompare(b.label, locale.value)))

const formOpen = ref(false)
/** The location being changed, or null for a new one. */
const editing = ref<Location | null>(null)
const form = useTemplateRef('form')
const blank = () => ({ name: '', address: { line1: '', line2: '', postalCode: '', city: '', region: '', country: 'NL' }, main: false })
const state = reactive(blank())
/** Someone else changed the location since the form was opened: saving waits for a reload. */
const changedMeanwhile = ref(false)

function openForm(location: Location | null) {
  editing.value = location
  changedMeanwhile.value = false
  Object.assign(state, location
    ? { name: location.name, address: { line2: '', region: '', ...location.address }, main: location.main }
    : blank())
  formOpen.value = true
}

const { busy: saving, run: save } = useApiAction(async () => {
  const body = {
    name: state.name,
    address: { ...state.address, line2: state.address.line2 || undefined, region: state.address.region || undefined },
    main: state.main
  }
  if (editing.value) {
    try {
      await $fetch(`/api/locations/${editing.value.id}`, { method: 'PUT', body: { ...body, baseUpdatedAt: editing.value.updatedAt } })
    } catch (error) {
      if (!isChangedMeanwhile(error)) throw error
      changedMeanwhile.value = true
      return
    }
  } else {
    await $fetch('/api/locations', { method: 'POST', body })
  }
  toast.add({ title: t('locations.saved'), color: 'success' })
  formOpen.value = false
  await refresh()
}, { failed: 'locations.saveFailed', form })

/** Loads the location as it is now into the form; what was changed here goes. */
const reload = useReloadedEditor(refresh, (id: string | undefined) => locations.value.find(location => location.id === id), openForm, () => {
  formOpen.value = false
})
const reloadForm = () => reload(editing.value?.id)

async function remove(location: Location) {
  const ok = await confirm({
    title: t('locations.removeTitle', { name: location.name }),
    description: t(location.main ? 'locations.removeMainDescription' : 'locations.removeDescription'),
    confirmLabel: t('locations.remove'),
    danger: true
  })
  if (!ok) return
  try {
    await $fetch(`/api/locations/${location.id}`, { method: 'DELETE' })
    await refresh()
    toast.add({ title: t('locations.removed'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('locations.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}

const columns = computed<TableColumn<Location>[]>(() => [
  {
    accessorKey: 'name',
    header: t('locations.columns.name'),
    cell: ({ row }) => h('div', { class: 'flex flex-wrap items-center gap-2' }, [
      h('span', { class: 'font-medium' }, row.original.name),
      row.original.main ? h(UBadge, { color: 'primary', variant: 'subtle' }, () => t('locations.main')) : null
    ])
  },
  {
    accessorKey: 'address',
    header: t('locations.columns.address'),
    cell: ({ row }) => h('span', { class: 'text-sm' }, formatAddress(row.original.address, { locale: locale.value }).join(', '))
  },
  {
    id: 'actions',
    cell: ({ row }) => canChange.value
      ? h('div', { class: 'flex justify-end gap-1' }, [
          h(UButton, { 'label': t('locations.edit'), 'color': 'neutral', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('locations.edit')}: ${row.original.name}`, 'onClick': () => openForm(row.original) }),
          h(UButton, { 'label': t('locations.remove'), 'color': 'error', 'variant': 'ghost', 'size': 'sm', 'aria-label': `${t('locations.remove')}: ${row.original.name}`, 'onClick': () => remove(row.original) })
        ])
      : null
  }
])
</script>

<template>
  <UDashboardPanel id="locations">
    <template #header>
      <UDashboardNavbar :title="t('locations.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            v-if="canChange"
            :label="t('locations.add')"
            icon="i-lucide-plus"
            data-testid="locations-add"
            @click="openForm(null)"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UAlert
        icon="i-lucide-info"
        color="neutral"
        variant="subtle"
        :description="t('locations.info')"
      />
      <ListError v-if="error" :error="error" @retry="refresh()" />
      <UTable
        v-else
        :data="locations"
        :columns="columns"
        data-testid="locations-list"
      >
        <template #empty>
          <ListEmpty icon="i-lucide-map-pin" :title="t('locations.empty')" :description="t('locations.emptyHint')" />
        </template>
      </UTable>

      <UModal v-model:open="formOpen" :title="editing ? t('locations.editTitle') : t('locations.addTitle')">
        <template #body>
          <UForm
            ref="form"
            :state="state"
            :validate-on="['input', 'change']"
            class="flex flex-col gap-4"
            @submit="save"
          >
            <UFormField
              :label="t('locations.fields.name')"
              name="name"
              required
              :help="t('locations.fields.nameHelp')"
            >
              <UInput v-model="state.name" class="w-full" data-testid="locations-name" />
            </UFormField>
            <UFormField :label="t('locations.fields.line1')" name="address.line1" required>
              <UInput
                v-model="state.address.line1"
                class="w-full"
                autocomplete="address-line1"
                data-testid="locations-line1"
              />
            </UFormField>
            <UFormField :label="t('locations.fields.line2')" name="address.line2">
              <UInput v-model="state.address.line2" class="w-full" autocomplete="address-line2" />
            </UFormField>
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="t('locations.fields.postalCode')" name="address.postalCode" required>
                <UInput
                  v-model="state.address.postalCode"
                  class="w-full"
                  autocomplete="postal-code"
                  data-testid="locations-postcode"
                />
              </UFormField>
              <UFormField :label="t('locations.fields.city')" name="address.city" required>
                <UInput
                  v-model="state.address.city"
                  class="w-full"
                  autocomplete="address-level2"
                  data-testid="locations-city"
                />
              </UFormField>
            </div>
            <UFormField :label="t('locations.fields.region')" name="address.region">
              <UInput v-model="state.address.region" class="w-full" autocomplete="address-level1" />
            </UFormField>
            <UFormField :label="t('locations.fields.country')" name="address.country" required>
              <USelectMenu
                v-model="state.address.country"
                :items="countries"
                value-key="value"
                class="w-full"
                data-testid="locations-country"
              />
            </UFormField>
            <UCheckbox
              v-if="!editing?.main && (editing || locations.length)"
              v-model="state.main"
              :label="t('locations.makeMain')"
              :description="t('locations.makeMainHelp')"
              data-testid="locations-main"
            />
            <ChangedMeanwhileAlert v-if="changedMeanwhile" test-id="locations-changed" @reload="reloadForm" />
            <div class="flex justify-end gap-2">
              <UButton
                color="neutral"
                variant="ghost"
                :label="t('common.actions.cancel')"
                @click="formOpen = false"
              />
              <UButton
                type="submit"
                :label="editing ? t('locations.save') : t('locations.create')"
                :loading="saving"
                :disabled="changedMeanwhile"
                data-testid="locations-save"
              />
            </div>
          </UForm>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
