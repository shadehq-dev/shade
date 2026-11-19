<script setup lang="ts">
/**
 * "Back soon" (decision 0002 point 16.2): what a team member without `maintenance.manage` sees while maintenance mode is
 * on, at sign-in too, with the admin's message as text. "Try again" asks the API once more (and enters the admin when it
 * is off); signing out stays possible.
 */
definePageMeta({ layout: false, public: true })

const { t } = useI18n()
const session = useSession()
const maintenance = useMaintenance()
const checking = ref(false)

useHead({ title: () => t('app.maintenance.backSoon') })

async function tryAgain() {
  checking.value = true
  try {
    const teamMember = await session.fetch({ force: true })
    if (teamMember) await navigateTo('/')
    else if (!maintenance.closed.value) await navigateTo('/login')
  } finally {
    checking.value = false
  }
}
</script>

<template>
  <div class="flex min-h-svh items-center justify-center p-4">
    <UPageCard class="w-full max-w-md" variant="subtle" data-testid="maintenance-screen">
      <div class="flex flex-col items-center gap-3 text-center">
        <UColorModeImage
          light="/brand/shade-logo-ink.svg"
          dark="/brand/shade-logo-white.svg"
          alt="SHADE"
          class="mb-2 h-8 w-auto"
        />
        <UIcon name="i-lucide-construction" class="size-8 text-muted" aria-hidden="true" />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ t('app.maintenance.backSoon') }}
        </h1>
        <p class="text-muted">
          {{ t('app.maintenance.closed') }}
        </p>
        <p v-if="maintenance.closed.value?.message" class="whitespace-pre-line text-default" data-testid="maintenance-message">
          {{ maintenance.closed.value.message }}
        </p>
        <div class="mt-2 flex flex-wrap justify-center gap-2">
          <UButton
            :label="t('app.maintenance.tryAgain')"
            icon="i-lucide-refresh-cw"
            :loading="checking"
            data-testid="maintenance-try-again"
            @click="tryAgain"
          />
          <UButton
            :label="t('app.maintenance.signOut')"
            color="neutral"
            variant="outline"
            @click="session.logout()"
          />
        </div>
      </div>
    </UPageCard>
  </div>
</template>
