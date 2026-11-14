<script setup lang="ts">
import type { SecretsRotationStatus } from '../../shared/secrets-rotation'

/**
 * A warning at the top of Settings while APP_SECRET is rotated (decision 0003 point 12): APP_SECRET_PREVIOUS is still
 * set, with how many of core's stored values are not yet sealed with the new APP_SECRET, or, when none is, whether
 * `rotate-secrets` has finished with it (plugins' own values included). The operator runs
 * `rotate-secrets`, then removes APP_SECRET_PREVIOUS; until then this stays. Nothing to do here in the admin: the
 * environment is the operator's. Admins only (`errors.read`, as the backups' status).
 */
const { t } = useI18n()
const { data } = await useFetch<SecretsRotationStatus | null>('/api/health/secrets', { default: () => null })
</script>

<template>
  <UAlert
    v-if="data && data.previousKeys > 0"
    data-testid="secrets-rotation-alert"
    color="warning"
    variant="subtle"
    icon="i-lucide-key-round"
    :title="t('pluginManager.secretsRotation.title')"
  >
    <template #description>
      <p data-testid="secrets-rotation-left">
        {{ data.oldValues ? t('pluginManager.secretsRotation.left', data.oldValues) : data.finished ? t('pluginManager.secretsRotation.noneLeft') : t('pluginManager.secretsRotation.notFinished') }}
      </p>
      <TechnicalDetails>{{ t('pluginManager.secretsRotation.technical') }}</TechnicalDetails>
    </template>
  </UAlert>
</template>
