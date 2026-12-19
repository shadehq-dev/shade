<script setup lang="ts">
import type { TableColumn, TabsItem } from '@nuxt/ui'

/** The Nuxt UI parts the admin uses, in the states the theme styles (buttons, fields, badges, tabs, tables, overlays). */
const { t } = useI18n()
const toast = useToast()

const COLORS = ['primary', 'neutral', 'success', 'warning', 'error', 'info'] as const
const VARIANTS = ['solid', 'outline', 'soft', 'subtle', 'ghost', 'link'] as const
const SIZES = ['xs', 'sm', 'md', 'lg', 'xl'] as const
const ALERT_COLORS = ['info', 'success', 'warning', 'error'] as const
const BADGE_VARIANTS = ['solid', 'outline', 'soft', 'subtle'] as const

const text = ref('')
const select = ref('one')
const multi = ref(['one'])
const checked = ref(true)
const switched = ref(true)
const radio = ref('one')
const slider = ref(40)
const options = computed(() => ['one', 'two', 'three'].map(value => ({ value, label: t(`gallery.parts.option.${value}`) })))
const tab = ref('first')
const tabs = computed<TabsItem[]>(() => ['first', 'second', 'third'].map(value => ({ value, label: t(`gallery.parts.tab.${value}`), icon: 'i-lucide-circle' })))
const modalOpen = ref(false)
const slideoverOpen = ref(false)

interface Row { id: number, name: string, state: string, amount: string }
const rows = computed<Row[]>(() => [1, 2, 3].map(id => ({ id, name: t(`gallery.parts.row.${id}`), state: t(`gallery.parts.state.${id}`), amount: `€ ${id * 12},50` })))
const columns = computed<TableColumn<Row>[]>(() => [
  { accessorKey: 'name', header: t('gallery.parts.table.name') },
  { accessorKey: 'state', header: t('gallery.parts.table.state') },
  { accessorKey: 'amount', header: t('gallery.parts.table.amount'), meta: { class: { th: 'text-right', td: 'text-right font-mono' } } }
])
const menu = computed(() => [[{ label: t('gallery.parts.menu.edit'), icon: 'i-lucide-pencil' }, { label: t('gallery.parts.menu.delete'), icon: 'i-lucide-trash-2', color: 'error' as const }]])
const breadcrumb = computed(() => [{ label: t('gallery.parts.breadcrumb.home'), to: '/' }, { label: t('gallery.parts.breadcrumb.gallery') }])
const page = ref(2)

function showToast() {
  toast.add({ title: t('gallery.parts.toast.title'), description: t('gallery.parts.toast.description'), color: 'success', icon: 'i-lucide-check' })
}
</script>

<template>
  <div class="flex flex-col gap-10">
    <GallerySection id="buttons" :title="t('gallery.parts.buttons')">
      <div v-for="variant in VARIANTS" :key="variant" class="flex flex-wrap items-center gap-2">
        <UButton
          v-for="color in COLORS"
          :key="color"
          :color="color"
          :variant="variant"
          :label="t(`gallery.parts.color.${color}`)"
        />
        <UButton :variant="variant" icon="i-lucide-plus" :label="t('gallery.parts.withIcon')" />
        <UButton :variant="variant" :label="t('gallery.parts.disabled')" disabled />
        <UButton :variant="variant" :label="t('gallery.parts.loading')" loading />
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <UButton
          v-for="size in SIZES"
          :key="size"
          :size="size"
          :label="size"
        />
        <UButton icon="i-lucide-settings" :aria-label="t('gallery.parts.iconOnly')" variant="outline" />
        <UFieldGroup>
          <UButton variant="outline" :label="t('gallery.parts.tab.first')" />
          <UButton variant="outline" :label="t('gallery.parts.tab.second')" />
        </UFieldGroup>
      </div>
    </GallerySection>

    <GallerySection id="fields" :title="t('gallery.parts.fields')">
      <div class="grid gap-4 md:grid-cols-2">
        <UFormField :label="t('gallery.parts.input')" :description="t('gallery.parts.hint')">
          <UInput v-model="text" class="w-full" :placeholder="t('gallery.parts.placeholder')" />
        </UFormField>
        <UFormField :label="t('gallery.parts.inputError')" :error="t('gallery.parts.errorText')">
          <UInput class="w-full" model-value="x" />
        </UFormField>
        <UFormField :label="t('gallery.parts.inputDisabled')">
          <UInput
            class="w-full"
            model-value=""
            disabled
            :placeholder="t('gallery.parts.placeholder')"
          />
        </UFormField>
        <UFormField :label="t('gallery.parts.inputIcon')">
          <UInput class="w-full" icon="i-lucide-search" :placeholder="t('gallery.parts.search')" />
        </UFormField>
        <UFormField :label="t('gallery.parts.select')">
          <USelect v-model="select" class="w-full" :items="options" />
        </UFormField>
        <UFormField :label="t('gallery.parts.selectMenu')">
          <USelectMenu
            v-model="multi"
            class="w-full"
            :items="options"
            multiple
            value-key="value"
          />
        </UFormField>
        <UFormField :label="t('gallery.parts.textarea')" class="md:col-span-2">
          <UTextarea class="w-full" :rows="3" :placeholder="t('gallery.parts.placeholder')" />
        </UFormField>
      </div>
      <div class="flex flex-wrap items-center gap-6">
        <UCheckbox v-model="checked" :label="t('gallery.parts.checkbox')" />
        <USwitch v-model="switched" :label="t('gallery.parts.switch')" />
        <URadioGroup
          v-model="radio"
          :items="options"
          orientation="horizontal"
          :legend="t('gallery.parts.radio')"
        />
      </div>
      <USlider v-model="slider" class="max-w-xs" :aria-label="t('gallery.parts.slider')" />
    </GallerySection>

    <GallerySection id="feedback" :title="t('gallery.parts.feedback')">
      <div v-for="variant in BADGE_VARIANTS" :key="variant" class="flex flex-wrap items-center gap-2">
        <UBadge
          v-for="color in COLORS"
          :key="color"
          :color="color"
          :variant="variant"
          :label="t(`gallery.parts.color.${color}`)"
        />
      </div>
      <div class="grid gap-3 md:grid-cols-2">
        <UAlert
          v-for="color in ALERT_COLORS"
          :key="color"
          :color="color"
          variant="subtle"
          icon="i-lucide-info"
          :title="t(`gallery.parts.color.${color}`)"
          :description="t('gallery.parts.alertText')"
        />
      </div>
      <UProgress :model-value="60" class="max-w-xs" :aria-label="t('gallery.parts.progress')" />
      <div class="flex items-center gap-3">
        <USkeleton class="size-10 rounded-full" />
        <USkeleton class="h-4 w-48" />
      </div>
      <UEmpty icon="i-lucide-inbox" :title="t('gallery.parts.emptyTitle')" :description="t('gallery.parts.emptyText')" />
    </GallerySection>

    <GallerySection id="navigation" :title="t('gallery.parts.navigation')">
      <UTabs v-model="tab" :items="tabs" :content="false" />
      <UTabs :items="tabs" :content="false" variant="link" />
      <UBreadcrumb :items="breadcrumb" />
      <UPagination v-model:page="page" :total="50" :items-per-page="10" />
    </GallerySection>

    <GallerySection id="data" :title="t('gallery.parts.data')">
      <UTable :data="rows" :columns="columns" />
      <div class="grid gap-4 md:grid-cols-2">
        <UCard>
          <template #header>
            <h4 class="font-semibold text-highlighted">
              {{ t('gallery.parts.card') }}
            </h4>
          </template>
          <p class="text-sm text-muted">
            {{ t('gallery.parts.cardText') }}
          </p>
        </UCard>
        <UPageCard :title="t('gallery.parts.pageCard')" :description="t('gallery.parts.cardText')" variant="subtle" />
      </div>
    </GallerySection>

    <GallerySection id="overlays" :title="t('gallery.parts.overlays')">
      <div class="flex flex-wrap items-center gap-2">
        <UButton
          variant="outline"
          :label="t('gallery.parts.openModal')"
          data-testid="gallery-open-modal"
          @click="modalOpen = true"
        />
        <UButton variant="outline" :label="t('gallery.parts.openSlideover')" @click="slideoverOpen = true" />
        <UButton
          variant="outline"
          :label="t('gallery.parts.showToast')"
          data-testid="gallery-show-toast"
          @click="showToast"
        />
        <UTooltip :text="t('gallery.parts.tooltipText')">
          <UButton variant="outline" icon="i-lucide-info" :label="t('gallery.parts.tooltip')" />
        </UTooltip>
        <UDropdownMenu :items="menu">
          <UButton variant="outline" trailing-icon="i-lucide-chevron-down" :label="t('gallery.parts.menu.label')" />
        </UDropdownMenu>
        <UPopover>
          <UButton variant="outline" :label="t('gallery.parts.popover')" />
          <template #content>
            <p class="p-4 text-sm">
              {{ t('gallery.parts.popoverText') }}
            </p>
          </template>
        </UPopover>
      </div>
      <UModal v-model:open="modalOpen" :title="t('gallery.parts.modalTitle')" :description="t('gallery.parts.modalText')">
        <template #footer>
          <UButton
            variant="outline"
            color="neutral"
            :label="t('common.actions.cancel')"
            @click="modalOpen = false"
          />
          <UButton :label="t('common.actions.confirm')" @click="modalOpen = false" />
        </template>
      </UModal>
      <USlideover v-model:open="slideoverOpen" :title="t('gallery.parts.slideoverTitle')" :description="t('gallery.parts.modalText')" />
    </GallerySection>
  </div>
</template>
