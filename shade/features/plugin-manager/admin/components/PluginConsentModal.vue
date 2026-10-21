<script setup lang="ts">
import type { PluginConsent } from '../../shared/untrusted'

/**
 * The consent for an untrusted plugin (decision 0008): what it asks for, in plain words, and what changed since the
 * installed version. The admin installs it by typing its name. It is installed switched off.
 */
const props = defineProps<{ file: unknown, consent: PluginConsent }>()
const emit = defineEmits<{ close: [], installed: [] }>()

const { t } = useI18n()
const toast = useToast()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const confirmText = ref('')
const busy = ref(false)
const isNew = (capability: string) => !!props.consent.installed && !props.consent.installed.capabilities.includes(capability as never)
const newHost = (host: string) => !!props.consent.installed && !props.consent.installed.hosts.includes(host)
const publicRoutes = computed(() => props.consent.routes.filter(route => route.auth === 'public').length)
const editorRoutes = computed(() => props.consent.routes.filter(route => route.auth === 'session').length)

async function install() {
  busy.value = true
  try {
    await $fetch('/api/plugins/uploads', { method: 'POST', body: { file: props.file, confirmName: confirmText.value.trim() } })
    toast.add({ title: t('plugins.untrusted.installed', { name: props.consent.name }), color: 'success' })
    emit('installed')
  } catch (error) {
    toast.add({ title: t('plugins.untrusted.installFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="t(consent.installed ? 'plugins.untrusted.consent.updateTitle' : 'plugins.untrusted.consent.title', { name: consent.name })">
    <template #body>
      <div class="flex flex-col gap-4 text-sm" data-testid="plugin-consent">
        <div>
          <p class="font-medium text-highlighted">
            {{ consent.name }} {{ consent.version }}
            <span v-if="consent.installed" class="font-normal text-muted">{{ t('plugins.untrusted.consent.from', { version: consent.installed.version }) }}</span>
          </p>
          <p class="text-muted">
            {{ consent.description }}
          </p>
          <p class="text-xs text-dimmed">
            {{ consent.author ? t('plugins.untrusted.consent.author', { author: consent.author }) : t('plugins.untrusted.consent.noAuthor') }}
          </p>
        </div>
        <!-- Who signed it (decision 0007): a signature says who made it, not what it may do. -->
        <UAlert
          v-if="consent.signature.status === 'trusted'"
          color="success"
          variant="subtle"
          icon="i-lucide-badge-check"
          :description="t('plugins.untrusted.consent.signed', { key: consent.signature.key ?? '' })"
          data-testid="plugin-consent-signature"
        />
        <UAlert
          v-else
          color="warning"
          variant="subtle"
          icon="i-lucide-shield-alert"
          :description="consent.signature.status === 'unknown' ? t('plugins.untrusted.consent.unknownKey', { key: consent.signature.key ?? '' }) : t('plugins.untrusted.consent.unchecked')"
          data-testid="plugin-consent-signature"
        />
        <UAlert
          v-if="consent.losesSignature"
          color="error"
          variant="subtle"
          icon="i-lucide-badge-alert"
          :description="t('plugins.untrusted.consent.losesSignature')"
        />
        <div>
          <p class="font-medium text-highlighted">
            {{ t('plugins.untrusted.consent.asks') }}
          </p>
          <ul class="mt-1 flex list-disc flex-col gap-1 pl-5 text-muted">
            <li>{{ t('plugins.untrusted.capabilities.kv') }}</li>
            <li v-for="capability in consent.capabilities" :key="capability">
              {{ t(`plugins.untrusted.capabilities.${capability.replace(':', '_')}`) }}
              <UBadge
                v-if="isNew(capability)"
                color="warning"
                variant="subtle"
                size="sm"
                :label="t('plugins.untrusted.consent.new')"
              />
            </li>
            <li v-if="publicRoutes">
              {{ t('plugins.untrusted.consent.publicRoutes', { count: publicRoutes }) }}
            </li>
            <li v-if="editorRoutes">
              {{ t('plugins.untrusted.consent.editorRoutes', { count: editorRoutes }) }}
            </li>
            <li v-if="consent.hooks.length">
              {{ t('plugins.untrusted.consent.hooks') }}
            </li>
            <!-- Admin pages described with fields (decision 0007): forms SHADE renders, for admins. -->
            <li v-if="consent.adminPages.length">
              {{ t('plugins.untrusted.consent.adminPages', { names: consent.adminPages.join(', ') }) }}
              <UBadge
                v-if="consent.installed && consent.adminPages.some(page => !consent.installed!.adminPages.includes(page))"
                color="warning"
                variant="subtle"
                size="sm"
                :label="t('plugins.untrusted.consent.new')"
              />
            </li>
            <!-- Blocks built from existing blocks (decision 0007): no code reaches visitors. -->
            <li v-if="consent.blocks.length">
              {{ t('plugins.untrusted.consent.blocks', { names: consent.blocks.join(', ') }) }}
              <UBadge
                v-if="consent.installed && consent.blocks.some(block => !consent.installed!.blocks.includes(block))"
                color="warning"
                variant="subtle"
                size="sm"
                :label="t('plugins.untrusted.consent.new')"
              />
            </li>
          </ul>
        </div>
        <div v-if="consent.hosts.length">
          <p class="font-medium text-highlighted">
            {{ t('plugins.untrusted.consent.hosts') }}
          </p>
          <ul class="mt-1 flex flex-col gap-1 font-mono text-xs text-muted">
            <li v-for="host in consent.hosts" :key="host">
              {{ host }}
              <UBadge
                v-if="newHost(host)"
                color="warning"
                variant="subtle"
                size="sm"
                :label="t('plugins.untrusted.consent.new')"
              />
            </li>
          </ul>
        </div>
        <p class="text-muted">
          {{ t('plugins.untrusted.consent.never') }}
        </p>
        <UFormField :label="t('plugins.untrusted.confirmName', { name: consent.name })" name="confirmName">
          <UInput
            v-model="confirmText"
            autocomplete="off"
            class="w-full"
            data-testid="plugin-consent-name"
          />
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
          :label="t(consent.installed ? 'plugins.untrusted.consent.update' : 'plugins.untrusted.consent.install')"
          :loading="busy"
          :disabled="confirmText.trim() !== consent.name"
          @click="install"
        />
      </div>
    </template>
  </UModal>
</template>
