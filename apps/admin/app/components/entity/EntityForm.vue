<script setup lang="ts">
import { emptyItem } from '@shadestack/core/fields'
import type { Action, EntityDescriptor, RecordRow, ValidationIssue } from '@shadestack/core/schema'

/**
 * The generated form of one record entity (RS5e): the declaration's fields through FieldForm (a FieldRenderer per
 * field), served at the entity's own routes — POST to create, PATCH to edit, DELETE behind a question. The server's
 * VALIDATION issues (paths `data.<field>`) appear next to their fields. `id` null starts a new record. Labels come from
 * the descriptor as declared and are shown in the admin's language, through the module's locales (useLabel).
 * Emits `saved` with the row the API answered and `deleted` after a delete.
 */
const props = defineProps<{
  descriptor: EntityDescriptor
  /** The record's id, or null for a new one. */
  id: string | null
}>()

const emit = defineEmits<{
  saved: [row: RecordRow]
  deleted: []
}>()

const { t } = useI18n()
const toast = useToast()
const can = useCan()
const label = useLabel()
const labelled = useLabelledField()

const fields = computed(() => props.descriptor.fields.map(field => labelled(field)))
const itemLabel = computed(() => label(props.descriptor.labels.singular))

// The record being edited, when there is one.
const { data: record, error } = await useFetch<RecordRow>(() => (props.id ? `${props.descriptor.path}/${props.id}` : ''))

const draft = ref<Record<string, unknown>>(emptyItem(props.descriptor.fields))
watch(record, (row) => {
  if (row) draft.value = { ...row.data }
}, { immediate: true })
const issues = ref<readonly ValidationIssue[]>([])

const saving = ref(false)

/** Saves the draft: POST for a new record, PATCH for an existing one; the API's VALIDATION issues go to their fields. */
async function save() {
  issues.value = []
  saving.value = true
  try {
    const url = (props.descriptor.path + (props.id ? `/${props.id}` : '')) as string
    const row = await $fetch<RecordRow>(url, {
      method: props.id ? 'PATCH' : 'POST',
      body: { data: draft.value }
    })
    toast.add({ title: t(props.id ? 'common.entities.savedToast' : 'common.entities.createdToast', { item: itemLabel.value }), color: 'success' })
    emit('saved', row)
  } catch (error) {
    issues.value = apiErrorOf(error)?.issues ?? []
    toast.add({ title: t('common.list.loadFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}

const confirm = useConfirm()
const deleting = ref(false)

/** Asks once, then deletes the record (to the trash where the entity says so). */
async function destroy() {
  const ok = await confirm({
    title: t('common.entities.deleteTitle', { item: itemLabel.value }),
    description: t('common.entities.deleteDescription'),
    confirmLabel: t('common.entities.deleteConfirm'),
    danger: true
  })
  if (!ok || !props.id) return
  deleting.value = true
  try {
    await $fetch(`${props.descriptor.path}/${props.id}` as string, { method: 'DELETE' })
    toast.add({ title: t('common.entities.deletedToast', { item: itemLabel.value }), color: 'success' })
    emit('deleted')
  } catch (error) {
    toast.add({ title: t('common.list.loadFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    deleting.value = false
  }
}

const canWrite = computed(() => can((props.id ? props.descriptor.permissions.update : props.descriptor.permissions.create) as Action))
const canDelete = computed(() => !!props.id && can(props.descriptor.permissions.delete as Action))
</script>

<template>
  <div class="flex flex-col gap-4" data-testid="entity-form">
    <ListError v-if="error" :error="error" />
    <form v-else class="flex flex-col gap-4" @submit.prevent="save">
      <FieldForm
        v-model="draft"
        :fields="fields"
        :issues="issues"
        issue-prefix="data"
        :disabled="!canWrite"
      />
      <div class="flex items-center gap-2">
        <UButton
          type="submit"
          :label="t('common.actions.save')"
          :loading="saving"
          :disabled="!canWrite"
          data-testid="entity-save"
        />
        <UButton
          v-if="canDelete"
          :label="t('common.actions.delete')"
          color="error"
          variant="outline"
          :loading="deleting"
          data-testid="entity-delete"
          @click="destroy"
        />
      </div>
    </form>
  </div>
</template>
