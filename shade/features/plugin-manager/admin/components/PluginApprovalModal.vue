<script setup lang="ts">
import type { ApprovalChecks, PendingApproval } from '../../shared/trust'

/**
 * Approving one server package (decision 0007 point 6): its checks, each acknowledged; the capability consent with the
 * plain warning; signing in again with the password and a two-factor code or a passkey (an admin with neither is sent
 * to their account page instead); the plugin's name typed. Scaffold (plugin platform, Phase 3): markup only, not
 * mounted yet.
 */
const props = defineProps<{ pending: PendingApproval }>()
const emit = defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

// TODO(Dimitri): the checks from `GET /api/plugins/approvals/:name`, and whether this admin has two-factor or a passkey
// (plugin platform design §2.3 steps 2 and 4).
const checks = ref<ApprovalChecks | null>(null)
const hasSecondFactor = ref(false)
const acknowledged = ref<string[]>([])
const password = ref('')
const code = ref('')
const typedName = ref('')

// TODO(Dimitri): `POST /api/plugins/approvals/reauthenticate` for a ticket, then `POST /api/plugins/approvals/:name/approve`
// with `{ hash, ticket, typedName, accepted, acknowledged }` (plugin platform design §2.3 steps 4 and 5).
function approve() {
  void [props.pending, checks.value, acknowledged.value, password.value, code.value]
  emit('done')
}
</script>

<template>
  <UModal v-model:open="open" :title="t('plugins.approval.modalTitle', { name: pending.name })">
    <template #body>
      <div class="flex flex-col gap-4 text-sm">
        <UAlert
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :description="t('plugins.approval.warning')"
        />
        <h3 class="font-medium">
          {{ t('plugins.approval.checks') }}
        </h3>
        <!-- TODO(Dimitri): one item per finding of every check, not only the undeclared hosts (plugin platform design §2.3 step 5). -->
        <UCheckboxGroup v-model="acknowledged" :items="checks?.hosts.undeclared ?? []" :legend="t('plugins.approval.acknowledge')" />
        <template v-if="hasSecondFactor">
          <h3 class="font-medium">
            {{ t('plugins.approval.reauthenticate') }}
          </h3>
          <UFormField :label="t('plugins.approval.password')" name="password">
            <UInput
              v-model="password"
              type="password"
              autocomplete="current-password"
              class="w-full"
            />
          </UFormField>
          <UFormField :label="t('plugins.approval.code')" name="code">
            <UInput v-model="code" autocomplete="one-time-code" class="w-full" />
          </UFormField>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-key-round"
            :label="t('plugins.approval.passkey')"
            class="self-start"
          />
        </template>
        <UAlert
          v-else
          color="error"
          variant="subtle"
          :description="t('plugins.approval.needsSecondFactor')"
        >
          <template #actions>
            <UButton
              to="/account"
              color="neutral"
              variant="outline"
              size="sm"
              :label="t('plugins.approval.accountPage')"
            />
          </template>
        </UAlert>
        <UFormField :label="t('plugins.approval.typeName', { name: pending.name })" name="typedName">
          <UInput v-model="typedName" autocomplete="off" class="w-full" />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('common.actions.cancel')"
          @click="open = false"
        />
        <UButton
          color="warning"
          :label="t('plugins.approval.approve')"
          :disabled="!hasSecondFactor || typedName.trim() !== pending.name"
          @click="approve"
        />
      </div>
    </template>
  </UModal>
</template>
