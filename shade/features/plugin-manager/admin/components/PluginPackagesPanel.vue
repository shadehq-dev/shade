<script setup lang="ts">
import type { PluginAbilities } from '../../../../kernel/plugins/abilities'
import { ADMIN_PLACE_KINDS, type AdminPlaceKind, type PluginAdminPlaces } from '../../shared/admin-parts'
import { MAX_PLUGIN_PACKAGE_BYTES, PLUGIN_ABILITY_KINDS, pluginUseText, type InstalledPluginPackage, type PluginAbilityKind } from '../../shared/packages'
import type { UntrustedPluginSettingsInfo } from '../../shared/untrusted'

/**
 * Server packages of trusted plugins (decision 0007): signed by a key this instance trusts, they run like SHADE's own
 * plugins. A chosen package is checked by the API first; the consent lists what it can do beyond the admin, in plain
 * words, with what an update newly can marked (decision 0008), each action its own actor may perform in plain words
 * too (decision 0008), and the admin installs it after agreeing to trust it and to that list. Where it shows in the
 * admin besides its pages (dashboard cards, entry panels, settings sections) is listed for information (decision
 * 0009): nothing to agree to. Installs, updates and removals take effect after a restart, which this panel asks for.
 */
interface PackageSummary {
  name: string
  version: string
  description: string
  shade: string
  signedBy: string
  replaces: 'development' | 'installed' | null
  previousVersion: string | null
  abilities: PluginAbilities
  newAbilities: PluginAbilities
  asksForMore: boolean
  adminPlaces: PluginAdminPlaces
  newAdminPlaces: PluginAdminPlaces
  requires: { name: string, range: string, installed: string }[]
  sharedUses: { plugin: string, collection: string, actions: string[] }[]
}

const emit = defineEmits<{ changed: [] }>()

const { t } = useI18n()
const toast = useToast()
const { data, refresh } = await useFetch<{ packages: InstalledPluginPackage[], restartPending: boolean }>('/api/plugins/packages', { default: () => ({ packages: [], restartPending: false }) })
const { data: settings } = await useFetch<UntrustedPluginSettingsInfo>('/api/plugins/uploads/settings', { default: () => ({ allowUntrusted: false, trustedKeys: [] }) })

const input = ref<HTMLInputElement | null>(null)
const checking = ref(false)
const pending = ref<{ file: unknown, summary: PackageSummary } | null>(null)
const accepted = ref(false)
const installing = ref(false)
const removing = ref<string | null>(null)
const restarting = ref(false)

/** The kinds of abilities the pending package has, in the consent screen's order. */
const abilityKinds = computed(() => PLUGIN_ABILITY_KINDS.filter(kind => pending.value?.summary.abilities[kind]?.length))
const isNewAbility = (kind: PluginAbilityKind, name: string) => !!pending.value?.summary.previousVersion && !!pending.value.summary.newAbilities[kind]?.includes(name)
/** Where the pending package shows in the admin besides its pages, in the consent screen's order (decision 0009). */
const placeKinds = computed(() => ADMIN_PLACE_KINDS.filter(kind => pending.value?.summary.adminPlaces?.[kind]?.length))
const isNewPlace = (kind: AdminPlaceKind, name: string) => !!pending.value?.summary.previousVersion && !!pending.value.summary.newAdminPlaces?.[kind]?.includes(name)
/** A panel's collection by its name when known; widgets and sections by their ids. */
const placeName = (kind: AdminPlaceKind, name: string) => kind === 'panels' ? collections.bySlug.get(name)?.labels.plural ?? name : name

/** What a granted action lets the plugin do, in plain words (decision 0008); a collection by its name when known. */
const collections = useCollections()
function useWords(action: string): string {
  const { key, params } = pluginUseText(action)
  const words = t(key, params.collection ? { collection: collections.bySlug.get(params.collection)?.labels.plural ?? params.collection } : params)
  // Another plugin's shared collection (decision 0009): the consent names that plugin too.
  const shared = params.collection ? pending.value?.summary.sharedUses?.find(use => use.collection === params.collection) : undefined
  return shared ? `${words} ${t('plugins.packages.consent.uses.sharedBy', { plugin: shared.plugin })}` : words
}
/** The shared collections of a required plugin this package uses, by their names when known (decision 0009). */
const sharedOf = (plugin: string) => (pending.value?.summary.sharedUses ?? []).filter(use => use.plugin === plugin).map(use => collections.bySlug.get(use.collection)?.labels.plural ?? use.collection)

async function chosen(event: Event) {
  const picked = (event.target as HTMLInputElement).files?.[0]
  if (input.value) input.value.value = ''
  if (!picked) return
  if (picked.size > MAX_PLUGIN_PACKAGE_BYTES) {
    toast.add({ title: t('plugins.packages.tooLarge'), color: 'error' })
    return
  }
  let file: unknown
  try {
    file = JSON.parse(await picked.text())
  } catch {
    toast.add({ title: t('plugins.packages.notAPackage'), color: 'error' })
    return
  }
  checking.value = true
  try {
    const summary = await $fetch<PackageSummary>('/api/plugins/packages/check', { method: 'POST', body: { file } })
    accepted.value = false
    pending.value = { file, summary }
  } catch (error) {
    toast.add({ title: t('plugins.packages.notAPackage'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    checking.value = false
  }
}

async function install() {
  if (!pending.value) return
  installing.value = true
  try {
    // What the admin agreed to: trusting it, and what the consent listed it can do.
    await $fetch('/api/plugins/packages', { method: 'POST', body: { file: pending.value.file, acceptTrusted: true, acceptAbilities: pending.value.summary.abilities } })
    toast.add({ title: t('plugins.packages.installed', { name: pending.value.summary.name }), color: 'success' })
    pending.value = null
    await refresh()
    emit('changed')
  } catch (error) {
    toast.add({ title: t('plugins.packages.installFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    installing.value = false
  }
}

async function remove(name: string) {
  removing.value = name
  try {
    await $fetch(`/api/plugins/packages/${encodeURIComponent(name)}`, { method: 'DELETE' })
    toast.add({ title: t('plugins.packages.removed', { name }), color: 'success' })
    await refresh()
  } catch (error) {
    toast.add({ title: t('plugins.packages.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    removing.value = null
  }
}

async function restart() {
  restarting.value = true
  try {
    const { automatic } = await $fetch<{ automatic: boolean }>('/api/plugins/packages/restart', { method: 'POST' })
    toast.add(automatic
      ? { title: t('plugins.packages.restarting'), description: t('plugins.packages.restartingHelp'), color: 'success' }
      : { title: t('plugins.packages.restartByHand'), description: t('plugins.packages.restartByHandHelp'), color: 'warning' })
  } catch (error) {
    toast.add({ title: t('plugins.packages.restartFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    restarting.value = false
  }
}
</script>

<template>
  <section class="flex flex-col gap-3 rounded-md p-4 ring ring-default" data-testid="plugin-packages">
    <div class="flex items-start gap-4">
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold text-highlighted">
          {{ t('plugins.packages.title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('plugins.packages.help') }}
        </p>
      </div>
      <UButton
        icon="i-lucide-package-plus"
        :label="t('plugins.packages.install')"
        :loading="checking"
        :disabled="!settings.trustedKeys.length"
        data-testid="plugin-packages-install"
        @click="input?.click()"
      />
      <input
        ref="input"
        type="file"
        accept=".json,application/json"
        class="hidden"
        data-testid="plugin-packages-file"
        @change="chosen"
      >
    </div>

    <p v-if="!settings.trustedKeys.length" class="text-sm text-muted">
      {{ t('plugins.packages.noKeys') }}
    </p>

    <UAlert
      v-if="data.restartPending"
      color="warning"
      variant="subtle"
      icon="i-lucide-refresh-cw"
      :title="t('plugins.packages.restartPending')"
      :description="t('plugins.packages.restartPendingHelp')"
      data-testid="plugin-packages-restart"
      :actions="[{ label: t('plugins.packages.restart'), loading: restarting, onClick: restart }]"
    />

    <ul v-if="data.packages.length" class="flex flex-col divide-y divide-default text-sm">
      <li
        v-for="item in data.packages"
        :key="item.name"
        class="flex items-center gap-3 py-2"
        :data-testid="`plugin-package-${item.name}`"
      >
        <div class="min-w-0 flex-1">
          <p class="font-medium text-highlighted">
            {{ item.name }} <span class="font-normal text-muted">{{ item.version }}</span>
          </p>
          <p class="text-muted">
            {{ t('plugins.packages.signedBy', { key: item.signedBy }) }}
          </p>
          <!-- Left out at start: why in plain words, and the API's own details (English, as in its log). -->
          <p v-if="item.leftOut" class="mt-1 text-error" data-testid="plugin-package-left-out">
            {{ t(`plugins.packages.leftOutReason.${item.leftOut.reason}`) }}
            <span class="block text-xs text-muted">{{ item.leftOut.detail }}</span>
          </p>
        </div>
        <!-- Outlined when left out: red text on the subtle variant's tint is below 4.5:1 (WCAG 1.4.3). -->
        <UBadge
          :color="item.active ? 'success' : item.leftOut ? 'error' : 'warning'"
          :variant="item.leftOut ? 'outline' : 'subtle'"
          :label="item.active ? t('plugins.packages.active') : item.leftOut ? t('plugins.packages.leftOut') : t('plugins.packages.waiting')"
        />
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-trash-2"
          :aria-label="t('plugins.packages.remove', { name: item.name })"
          :loading="removing === item.name"
          @click="remove(item.name)"
        />
      </li>
    </ul>

    <UModal
      :open="!!pending"
      :title="pending?.summary.previousVersion ? t('plugins.packages.consent.updateTitle', { name: pending.summary.name }) : t('plugins.packages.consent.title', { name: pending?.summary.name ?? '' })"
      @update:open="(open) => { if (!open) pending = null }"
    >
      <template #body>
        <div v-if="pending" class="flex flex-col gap-3 text-sm" data-testid="plugin-package-consent">
          <p>
            <span class="font-medium text-highlighted">{{ pending.summary.name }} {{ pending.summary.version }}</span>
            <span v-if="pending.summary.previousVersion" class="text-muted"> {{ t('plugins.packages.consent.from', { version: pending.summary.previousVersion }) }}</span>
          </p>
          <p v-if="pending.summary.description" class="text-muted">
            {{ pending.summary.description }}
          </p>
          <p>{{ t('plugins.packages.consent.signedBy', { key: pending.summary.signedBy }) }}</p>
          <p v-if="pending.summary.replaces === 'development'" class="text-muted">
            {{ t('plugins.packages.consent.replacesDevelopment') }}
          </p>
          <UAlert
            color="error"
            variant="subtle"
            icon="i-lucide-shield-alert"
            :title="t('plugins.packages.consent.trusted')"
            :description="t('plugins.packages.consent.trustedHelp')"
          />
          <div data-testid="plugin-package-abilities">
            <p class="font-medium text-highlighted">
              {{ t('plugins.packages.consent.abilities.title') }}
            </p>
            <p v-if="pending.summary.previousVersion && pending.summary.asksForMore" class="mt-1 text-warning" data-testid="plugin-package-asks-more">
              {{ t('plugins.packages.consent.abilities.more', { version: pending.summary.previousVersion }) }}
            </p>
            <ul v-if="abilityKinds.length" class="mt-1 flex list-disc flex-col gap-2 pl-5 text-muted">
              <li v-for="kind in abilityKinds" :key="kind" :data-testid="`plugin-package-ability-${kind}`">
                {{ t(`plugins.packages.consent.abilities.${kind}`) }}
                <span class="mt-1 flex flex-wrap gap-1">
                  <span
                    v-for="name in pending.summary.abilities[kind]"
                    :key="name"
                    class="inline-flex items-center gap-1"
                    :data-testid="kind === 'uses' ? `plugin-package-use-${name}` : undefined"
                  >
                    <span v-if="kind === 'uses'">{{ useWords(name) }}</span>
                    <code class="rounded bg-elevated px-1 text-xs text-default">{{ name }}</code>
                    <UBadge
                      v-if="isNewAbility(kind, name)"
                      color="warning"
                      variant="subtle"
                      size="sm"
                      :label="t('plugins.packages.consent.abilities.new')"
                    />
                  </span>
                </span>
              </li>
            </ul>
            <p v-else class="mt-1 text-muted">
              {{ t('plugins.packages.consent.abilities.none') }}
            </p>
          </div>
          <div v-if="pending.summary.requires?.length" data-testid="plugin-package-requires">
            <p class="font-medium text-highlighted">
              {{ t('plugins.packages.consent.requires.title') }}
            </p>
            <ul class="mt-1 flex list-disc flex-col gap-2 pl-5 text-muted">
              <li v-for="required in pending.summary.requires" :key="required.name" :data-testid="`plugin-package-requires-${required.name}`">
                {{ t('plugins.packages.consent.requires.item', { name: required.name, range: required.range, installed: required.installed }) }}
                <span v-if="sharedOf(required.name).length" class="block">
                  {{ t('plugins.packages.consent.requires.shared', { collections: sharedOf(required.name).join(', ') }) }}
                </span>
              </li>
            </ul>
            <p class="mt-1 text-xs text-muted">
              {{ t('plugins.packages.consent.requires.help') }}
            </p>
          </div>
          <div data-testid="plugin-package-places">
            <p class="font-medium text-highlighted">
              {{ t('plugins.packages.consent.places.title') }}
            </p>
            <ul v-if="placeKinds.length" class="mt-1 flex list-disc flex-col gap-2 pl-5 text-muted">
              <li v-for="kind in placeKinds" :key="kind" :data-testid="`plugin-package-place-${kind}`">
                {{ t(`plugins.packages.consent.places.${kind}`) }}
                <span class="mt-1 flex flex-wrap gap-1">
                  <span v-for="name in pending.summary.adminPlaces[kind]" :key="name" class="inline-flex items-center gap-1">
                    <code class="rounded bg-elevated px-1 text-xs text-default">{{ placeName(kind, name) }}</code>
                    <UBadge
                      v-if="isNewPlace(kind, name)"
                      color="neutral"
                      variant="subtle"
                      size="sm"
                      :label="t('plugins.packages.consent.abilities.new')"
                    />
                  </span>
                </span>
              </li>
            </ul>
            <p v-else class="mt-1 text-muted">
              {{ t('plugins.packages.consent.places.none') }}
            </p>
            <p v-if="placeKinds.length" class="mt-1 text-xs text-muted">
              {{ t('plugins.packages.consent.places.help') }}
            </p>
          </div>
          <p class="text-muted">
            {{ t('plugins.packages.consent.afterRestart') }}
          </p>
          <UCheckbox v-model="accepted" :label="t('plugins.packages.consent.accept')" data-testid="plugin-package-accept" />
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :label="t('plugins.packages.consent.cancel')"
            @click="pending = null"
          />
          <UButton
            :label="pending?.summary.previousVersion ? t('plugins.packages.consent.update') : t('plugins.packages.consent.install')"
            :disabled="!accepted"
            :loading="installing"
            data-testid="plugin-package-confirm"
            @click="install"
          />
        </div>
      </template>
    </UModal>
  </section>
</template>
