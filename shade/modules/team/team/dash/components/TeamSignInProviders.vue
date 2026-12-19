<script setup lang="ts">
import type { TeamOidcSettings } from '../../shared/auth.ts'

/**
 * The team's identity providers (decision 0009 point 10), on the Team screen for admins: which are set, the domains,
 * whether editors must use them and the redirect address to register at each provider. Read-only: the operator sets
 * them in the environment (`SHADE_OIDC_*`), and the client secrets are never shown.
 */
const { t } = useI18n()
const { data } = useFetch<TeamOidcSettings | null>('/api/team/sign-in', { default: () => null })
</script>

<template>
  <UCard v-if="data" variant="subtle">
    <div class="flex flex-col gap-3 text-sm">
      <div>
        <h2 class="font-semibold text-highlighted">
          {{ t('team.signIn.title') }}
        </h2>
        <p class="text-muted">
          {{ t('team.signIn.intro') }}
        </p>
      </div>
      <dl class="grid gap-x-4 gap-y-2 sm:grid-cols-[max-content_1fr]">
        <template v-for="provider in data.providers" :key="provider.id">
          <dt class="font-medium">
            {{ t(`team.signIn.providers.${provider.id}`) }}
          </dt>
          <dd class="min-w-0">
            <span class="text-muted">{{ t('team.signIn.redirectUri') }}</span>
            <code class="ms-1 break-all text-xs">{{ provider.redirectUri }}</code>
          </dd>
        </template>
        <dt class="font-medium">
          {{ t('team.signIn.domains') }}
        </dt>
        <dd>{{ data.domains.join(', ') }}</dd>
        <dt class="font-medium">
          {{ t('team.signIn.editors') }}
        </dt>
        <dd>{{ data.required ? t('team.signIn.required') : t('team.signIn.optional') }}</dd>
      </dl>
    </div>
  </UCard>
</template>
