<script setup lang="ts">
import { ADMIN_PLACE_KINDS, type AdminPlaceKind } from '../../shared/admin-parts'
import { acceptedCapabilities, optionalSwitches, type InstallConsent } from '../../shared/install'
import { pluginUseText } from '../../shared/packages'

/**
 * The one install screen (decision 0011 point 12; batch B4b of decision 0002 point 7), for every way a plugin arrives:
 * a server package signed by a trusted key, one an admin approves, and a sandbox package. In one order: the plugin and
 * who vouches for it, what trusting it means, its capabilities generated from its declaration with what an update
 * newly asks for marked and a switch for each optional one, what its own actor may do, what it builds on, where it
 * shows in the admin, and the admin confirming: by typing its name where it becomes trusted (a signed server package,
 * an approval), with a checkbox for a sandbox package, which stays in the sandbox (Dimitri, 17 November 2026). An
 * approval adds its checks (`checks`) and signing in again
 * (`confirm`); `notice` stands in for the consent while it loads or can't be shown. `confirm` is emitted with the
 * capabilities agreed to, required ones on and optional ones as switched. Several packages uploaded at once (batch UP2)
 * are agreed to one after another (`step`), and installed together after the last; a package made for a later SHADE
 * says it is staged until that SHADE starts.
 */
const props = withDefaults(defineProps<{
  /** Null while it loads, or when it can't be installed now: the `notice` slot says why. */
  consent: InstallConsent | null
  /** The name in the title before the consent is there. */
  name: string
  busy: boolean
  /** Something else the path needs before confirming (an approval's findings, its password). */
  ready?: boolean
  /** Its place among several packages uploaded at once (batch UP2): before the last, confirming goes on to the next. */
  step?: { at: number, of: number } | null
}>(), { ready: true, step: null })
const emit = defineEmits<{ close: [], confirm: [accepted: Record<string, { on: boolean }>] }>()

const { t } = useI18n()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const typedName = ref('')
/** A sandbox package's confirmation: it stays untrusted, so a checkbox, not its name. */
const agreed = ref(false)
/** The optional capabilities switched on; an update starts from what was on. */
const optionalOn = ref<Record<string, boolean>>({})
watch(() => props.consent, (consent) => {
  if (consent) optionalOn.value = optionalSwitches(consent)
}, { immediate: true })

const update = computed(() => !!props.consent?.previousVersion)
const trusted = computed(() => props.consent?.capabilities.trust === 'trusted')
const title = computed(() => props.consent?.path === 'approval'
  ? t('pluginManager.install.approveTitle', { name: props.name })
  : t(update.value ? 'pluginManager.install.updateTitle' : 'pluginManager.install.title', { name: props.name }))
/** Typing its name where the plugin becomes trusted; the checkbox for a sandbox package. */
const byName = computed(() => props.consent?.path !== 'sandbox')
/** Before the last of several packages, confirming agrees and goes on to the next. */
const next = computed(() => !!props.step && props.step.at < props.step.of)
const confirmLabel = computed(() => {
  if (next.value) return t('pluginManager.install.next')
  if (props.consent?.path === 'approval') return t('pluginManager.install.approve')
  return t(update.value ? 'pluginManager.install.update' : 'pluginManager.install.install')
})
const confirmed = computed(() => byName.value ? typedName.value.trim() === props.consent?.name : agreed.value)
const canConfirm = computed(() => !!props.consent && !props.consent.capabilities.refused.length && props.ready && confirmed.value)

/** What a granted action lets the plugin do, in plain words (decision 0011); a collection by its name when known. */
const collections = useCollections()
function useWords(action: string): string {
  const { key, params } = pluginUseText(action)
  const words = t(key, params.collection ? { collection: collections.bySlug.get(params.collection)?.labels.plural ?? params.collection } : params)
  // Another plugin's shared collection (decision 0012): the consent names that plugin too.
  const shared = params.collection ? props.consent?.sharedUses.find(use => use.collection === params.collection) : undefined
  return shared ? `${words} ${t('pluginManager.packages.consent.uses.sharedBy', { plugin: shared.plugin })}` : words
}
const isNewUse = (use: string) => update.value && !!props.consent?.newUses.includes(use)
/** The shared collections of a required plugin this one uses, by their names when known (decision 0012). */
const sharedOf = (plugin: string) => (props.consent?.sharedUses ?? []).filter(use => use.plugin === plugin).map(use => collections.bySlug.get(use.collection)?.labels.plural ?? use.collection)
/** Where it shows in the admin besides its pages, in the screen's order (decision 0012). */
const placeKinds = computed(() => ADMIN_PLACE_KINDS.filter(kind => props.consent?.adminPlaces?.[kind]?.length))
const isNewPlace = (kind: AdminPlaceKind, name: string) => update.value && !!props.consent?.newAdminPlaces[kind]?.includes(name)
/** A panel's collection by its name when known; widgets and sections by their ids. */
const placeName = (kind: AdminPlaceKind, name: string) => kind === 'panels' ? (name === '*' ? t('pluginManager.install.everyCollection') : collections.bySlug.get(name)?.labels.plural ?? name) : name

function confirm() {
  if (props.consent && canConfirm.value) emit('confirm', acceptedCapabilities(props.consent, optionalOn.value))
}
</script>

<template>
  <UModal
    v-model:open="open"
    :dismissible="!busy"
    :close="!busy"
    :title="title"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="flex flex-col gap-4 text-sm" data-testid="plugin-install">
        <p v-if="step" class="text-xs text-muted" data-testid="plugin-install-step">
          {{ t('pluginManager.install.step', step) }}
        </p>
        <div v-if="consent">
          <p class="font-medium text-highlighted">
            {{ consent.name }} {{ consent.version }}
            <span v-if="consent.previousVersion" class="font-normal text-muted">{{ t('pluginManager.install.from', { version: consent.previousVersion }) }}</span>
          </p>
          <p v-if="consent.description" class="text-muted">
            {{ consent.description }}
          </p>
          <p v-if="consent.path === 'sandbox'" class="text-xs text-dimmed">
            {{ consent.author ? t('pluginManager.install.author', { author: consent.author }) : t('pluginManager.install.noAuthor') }}
          </p>
        </div>
        <!-- What changed since the installed version, from the package's signed changelog (batch UP1): an update only. -->
        <div v-if="consent?.previousVersion" data-testid="plugin-install-changelog">
          <p class="font-medium text-highlighted">
            {{ t('pluginManager.install.changelog.title', { version: consent.previousVersion }) }}
          </p>
          <p v-if="!consent.changelog.length" class="text-muted">
            {{ t('pluginManager.install.changelog.none') }}
          </p>
          <div v-else class="mt-1 flex max-h-60 flex-col gap-3 overflow-y-auto">
            <div v-for="entry in consent.changelog" :key="entry.version" :data-testid="`plugin-install-changelog-${entry.version}`">
              <p class="font-medium">
                {{ entry.version }}
              </p>
              <p class="whitespace-pre-line text-muted">
                {{ entry.notes }}
              </p>
            </div>
          </div>
        </div>
        <slot name="package" />
        <!-- Made for a later SHADE (batch UP2): stored now, it switches in when SHADE starts on a version it fits. -->
        <UAlert
          v-if="consent?.staged"
          color="info"
          variant="subtle"
          icon="i-lucide-clock"
          :title="t('pluginManager.install.staged.title', { range: consent.staged })"
          :description="t('pluginManager.install.staged.help', { version: consent.previousVersion ?? '' })"
          data-testid="plugin-install-staged"
        />

        <slot name="notice" />

        <template v-if="consent">
          <!-- Who vouches for it (decision 0011): a signature says who made it, an approval who checked it; neither says what it may do. -->
          <UAlert
            :color="consent.signer.status === 'trusted' || consent.signer.status === 'approval' ? 'success' : 'warning'"
            variant="subtle"
            :icon="consent.signer.status === 'trusted' || consent.signer.status === 'approval' ? 'i-lucide-badge-check' : 'i-lucide-shield-alert'"
            :description="t(`pluginManager.install.signer.${consent.signer.status}`, { key: consent.signer.key ?? '' })"
            data-testid="plugin-install-signature"
          />
          <UAlert
            v-if="consent.losesSignature"
            color="error"
            variant="subtle"
            icon="i-lucide-badge-alert"
            :description="t('pluginManager.install.losesSignature')"
          />
          <p v-if="consent.replacesDevelopment" class="text-muted">
            {{ t('pluginManager.install.replacesDevelopment') }}
          </p>
          <!-- What trusting it means: one line for each kind of plugin (decision 0011). -->
          <UAlert
            v-if="trusted"
            color="error"
            variant="subtle"
            icon="i-lucide-shield-alert"
            :title="t('pluginManager.install.trusted.title')"
            :description="t('pluginManager.install.trusted.help')"
          />

          <slot name="checks" />

          <!-- Generated from its capabilities declaration (decision 0011): a switch for each optional capability. -->
          <CapabilityConsentList
            v-model:on="optionalOn"
            :consent="consent.capabilities"
            :update="update"
            :previous-version="consent.previousVersion"
            test-prefix="plugin-install"
          />
          <p v-if="!trusted" class="text-muted">
            {{ t('pluginManager.install.never') }}
          </p>

          <!-- What its own actor may do with core's actions (decision 0011 point 14): not a capability, worded per action. -->
          <div v-if="consent.uses.length" data-testid="plugin-install-uses">
            <p class="text-muted">
              {{ t('pluginManager.install.usesTitle') }}
            </p>
            <ul class="mt-1 flex list-disc flex-col gap-1 pl-5 text-muted">
              <li
                v-for="use in consent.uses"
                :key="use"
                class="inline-flex flex-wrap items-center gap-1"
                :data-testid="`plugin-install-use-${use}`"
              >
                <span>{{ useWords(use) }}</span>
                <code class="rounded bg-elevated px-1 text-xs text-default">{{ use }}</code>
                <UBadge
                  v-if="isNewUse(use)"
                  color="warning"
                  variant="subtle"
                  size="sm"
                  :label="t('pluginManager.capabilities.new')"
                />
              </li>
            </ul>
          </div>

          <div v-if="consent.requires.length" data-testid="plugin-install-requires">
            <p class="font-medium text-highlighted">
              {{ t('pluginManager.install.requires.title') }}
            </p>
            <ul class="mt-1 flex list-disc flex-col gap-2 pl-5 text-muted">
              <li v-for="required in consent.requires" :key="required.name" :data-testid="`plugin-install-requires-${required.name}`">
                {{ t('pluginManager.install.requires.item', { name: required.name, range: required.range, installed: required.installed }) }}
                <span v-if="sharedOf(required.name).length" class="block">
                  {{ t('pluginManager.install.requires.shared', { collections: sharedOf(required.name).join(', ') }) }}
                </span>
              </li>
            </ul>
            <p class="mt-1 text-xs text-muted">
              {{ t('pluginManager.install.requires.help') }}
            </p>
          </div>

          <div v-if="consent.adminPlaces" data-testid="plugin-install-places">
            <p class="font-medium text-highlighted">
              {{ t('pluginManager.install.places.title') }}
            </p>
            <ul v-if="placeKinds.length" class="mt-1 flex list-disc flex-col gap-2 pl-5 text-muted">
              <li v-for="kind in placeKinds" :key="kind" :data-testid="`plugin-install-place-${kind}`">
                {{ t(`pluginManager.install.places.${kind}`) }}
                <span class="mt-1 flex flex-wrap gap-1">
                  <span v-for="placed in consent.adminPlaces[kind]" :key="placed" class="inline-flex items-center gap-1">
                    <code class="rounded bg-elevated px-1 text-xs text-default">{{ placeName(kind, placed) }}</code>
                    <UBadge
                      v-if="isNewPlace(kind, placed)"
                      color="neutral"
                      variant="subtle"
                      size="sm"
                      :label="t('pluginManager.capabilities.new')"
                    />
                  </span>
                </span>
              </li>
            </ul>
            <p v-else class="mt-1 text-muted">
              {{ t('pluginManager.install.places.none') }}
            </p>
            <p v-if="placeKinds.length" class="mt-1 text-xs text-muted">
              {{ t('pluginManager.install.places.help') }}
            </p>
          </div>
          <p v-if="trusted && !consent.staged" class="text-muted">
            {{ t('pluginManager.install.afterRestart') }}
          </p>

          <slot name="confirm" />

          <UFormField v-if="byName" :label="t('pluginManager.install.typeName', { name: consent.name })" name="typedName">
            <UInput
              v-model="typedName"
              autocomplete="off"
              class="w-full"
              data-testid="plugin-install-name"
            />
          </UFormField>
          <UCheckbox
            v-else
            v-model="agreed"
            :label="t('pluginManager.install.accept')"
            data-testid="plugin-install-accept"
          />
        </template>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('common.actions.cancel')"
          :disabled="busy"
          @click="open = false"
        />
        <UButton
          :color="consent?.path === 'approval' ? 'warning' : 'primary'"
          :label="confirmLabel"
          :loading="busy"
          :disabled="!canConfirm"
          data-testid="plugin-install-confirm"
          @click="confirm"
        />
      </div>
    </template>
  </UModal>
</template>
