<script setup lang="ts">
import { emailTextIssues, fillEmail, sampleValues, type EmailTemplateView, type EmailText } from '../../../../shared/templates'

// The route refuses what the sidebar hides (the API refuses it anyway).
definePageMeta({ can: 'settings.update' })

/**
 * One email's wording (decision 0013 point 23): the subject and body per language (a tab for each the email is kept in), the placeholders it fills (inserted at
 * the cursor), a preview with sample values, Save, Reset to default and a test to the admin's own address. Plain text only.
 * A required placeholder (a sign-in or reset link) must stay in the body; the screen says so before the API refuses it.
 */
const { t, locale } = useI18n()
const route = useRoute()
const toast = useToast()
const confirm = useConfirm()
const id = computed(() => String(route.params.id))
// A language's name in the admin's language (`Intl.DisplayNames`).
const { nameOf } = useLanguages()

const { data, error, refresh } = await useFetch<{ items: EmailTemplateView[] }>('/api/email/templates', { default: () => ({ items: [] }) })
const template = computed(() => data.value.items.find(item => item.id === id.value) ?? null)
// A module's email is named by the module (decision 0013 point 25), in the admin's language or else English; core's by this screen's texts.
const words = (item: EmailTemplateView, field: 'title' | 'description') => (item.plugin ? item.plugin[field][locale.value] ?? item.plugin[field].en ?? item.id : t(`email.messages.templates.${item.id}.${field}`))
const title = computed(() => (template.value ? words(template.value, 'title') : t('email.messages.title')))
useSeoMeta({ title: () => title.value })

type Texts = Record<string, EmailText>
/** The languages the email is kept in: the site's, the default first, then those its locale files add. */
const languages = computed(() => template.value?.order ?? [])
const savedTexts = (): Texts => Object.fromEntries(languages.value.map(language => [language, {
  subject: template.value?.languages[language]?.subject ?? '',
  body: template.value?.languages[language]?.body ?? ''
}]))
// The draft, and the question before leaving with changes that are not saved.
const { state, dirty, markSaved, reset } = useSettingsForm<Texts>(savedTexts)
// The admin's own language first when the email is kept in it, else the site's default.
const language = ref<string>(languages.value.includes(locale.value) ? locale.value : languages.value[0] ?? locale.value)
const languageTabs = computed(() => languages.value.map(code => ({ label: nameOf(code), value: code })))
const shown = computed(() => template.value?.languages[language.value])
// What is typed in the language shown (empty until the email is loaded).
const current = computed<EmailText>(() => state.value[language.value] ?? { subject: '', body: '' })
const changedMeanwhile = ref(false)

/** What is wrong with the text shown: a required placeholder missing, or one the email does not fill. */
const issues = computed(() => (template.value ? emailTextIssues(template.value.placeholders, current.value) : []))
const issueText = (path: 'subject' | 'body') => issues.value.filter(issue => issue.path === path).map(issue => t(issue.key!, issue.params ?? {})).join(' ') || undefined
const invalidIn = computed(() => languages.value.filter(code => template.value && state.value[code] && emailTextIssues(template.value.placeholders, state.value[code]).length))
const preview = computed(() => (template.value ? fillEmail(current.value, sampleValues(template.value.placeholders, language.value)) : null))

/** Where a placeholder goes: the field last typed in, at its cursor (the end of the body before either was used). */
const fields = { subject: ref<{ inputRef?: HTMLInputElement } | null>(null), body: ref<{ textareaRef?: HTMLTextAreaElement } | null>(null) }
const target = ref<{ field: 'subject' | 'body', start: number, end: number } | null>(null)
function remember(field: 'subject' | 'body', event: Event) {
  const element = event.target as HTMLInputElement | HTMLTextAreaElement
  target.value = { field, start: element.selectionStart ?? element.value.length, end: element.selectionEnd ?? element.value.length }
}
async function insert(name: string) {
  const text = state.value[language.value]
  if (!text) return
  const field = target.value?.field ?? 'body'
  const current = text[field]
  const start = target.value?.field === field ? target.value.start : current.length
  const end = target.value?.field === field ? target.value.end : current.length
  const token = `{${name}}`
  text[field] = current.slice(0, start) + token + current.slice(end)
  const cursor = start + token.length
  target.value = { field, start: cursor, end: cursor }
  await nextTick()
  const element = field === 'subject' ? fields.subject.value?.inputRef : fields.body.value?.textareaRef
  element?.focus()
  element?.setSelectionRange(cursor, cursor)
}

const saving = ref(false)
async function save() {
  if (!template.value || changedMeanwhile.value || invalidIn.value.length) return
  saving.value = true
  // A copy: what is typed while the save runs is not what was sent.
  const sent = JSON.parse(JSON.stringify(state.value)) as Texts
  const before = savedTexts()
  try {
    for (const code of languages.value) {
      const text = sent[code]
      if (!text || (text.subject === before[code]?.subject && text.body === before[code]?.body)) continue
      await $fetch(`/api/email/templates/${template.value.id}/${code}`, { method: 'PUT', body: { ...text, baseUpdatedAt: template.value.languages[code]?.updatedAt ?? null } })
    }
    markSaved(sent)
    toast.add({ title: t('email.messages.saved'), color: 'success' })
  } catch (failure) {
    if (isChangedMeanwhile(failure)) changedMeanwhile.value = true
    else toast.add({ title: t('email.messages.saveFailed'), description: apiErrorMessage(failure), color: 'error' })
  } finally {
    saving.value = false
    await refresh()
  }
}

const { busy: resetting, run: resetToDefault } = useApiAction(async () => {
  if (!template.value || !shown.value) return
  const sure = await confirm({ title: t('email.messages.resetTitle'), description: t('email.messages.resetDescription', { language: nameOf(language.value) }), confirmLabel: t('email.messages.reset') })
  if (!sure) return
  try {
    await $fetch(`/api/email/templates/${template.value.id}/${language.value}`, { method: 'DELETE', query: shown.value.updatedAt ? { baseUpdatedAt: shown.value.updatedAt } : {} })
  } catch (failure) {
    if (!isChangedMeanwhile(failure)) throw failure
    changedMeanwhile.value = true
    return
  }
  const resetIn = language.value
  const defaults = { ...shown.value.default }
  await refresh()
  await nextTick()
  // The default replaces what was typed in this language too.
  state.value[resetIn] = defaults
  toast.add({ title: t('email.messages.resetDone'), color: 'success' })
}, { failed: 'email.messages.resetFailed' })

const { busy: testing, run: sendTest } = useApiAction(async () => {
  if (!template.value) return
  const { to } = await $fetch<{ to: string }>(`/api/email/templates/${template.value.id}/test`, { method: 'POST', body: { language: language.value, ...current.value } })
  toast.add({ title: t('email.messages.testSent', { to }), color: 'success' })
}, { failed: 'email.messages.testFailed' })

/** Loads what was saved meanwhile; what was typed here goes. */
async function reload() {
  await refresh()
  await nextTick()
  reset()
  changedMeanwhile.value = false
}
</script>

<template>
  <UDashboardPanel id="email-message">
    <template #header>
      <AdminTopBar :title="title" :parent="{ label: t('email.tabs.messages'), to: '/email/messages' }">
        <template #right>
          <UButton
            v-if="template"
            :label="t('common.actions.save')"
            :loading="saving"
            :disabled="changedMeanwhile || !dirty || invalidIn.length > 0"
            @click="save"
          />
        </template>
      </AdminTopBar>
      <EmailTabs />
    </template>

    <template #body>
      <AdminPage>
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <ListEmpty v-else-if="!template" icon="i-lucide-mail-x" :title="t('email.errors.templateNotFound')" />
        <template v-else>
          <ULink to="/email/messages" class="self-start text-sm">
            ← {{ t('email.messages.back') }}
          </ULink>
          <p class="text-sm text-muted">
            {{ words(template, 'description') }}
          </p>
          <ChangedMeanwhileAlert v-if="changedMeanwhile" test-id="email-message-changed" @reload="reload" />

          <UTabs
            v-model="language"
            :items="languageTabs"
            :content="false"
            variant="link"
            class="w-full"
            :aria-label="t('email.messages.language')"
          />
          <p v-if="invalidIn.length" class="text-sm text-error" role="status">
            {{ t('email.messages.fixFirst', { languages: invalidIn.map(code => nameOf(code)).join(', ') }) }}
          </p>

          <AdminFormGrid>
            <UPageCard variant="subtle">
              <div class="flex flex-col gap-4">
                <div class="flex items-center gap-2 text-sm">
                  <UBadge
                    :color="shown?.edited ? 'primary' : 'neutral'"
                    variant="subtle"
                    :label="shown?.edited ? t('email.messages.edited') : t('email.messages.default')"
                    data-testid="email-message-state"
                  />
                </div>
                <UFormField :label="t('email.messages.subject')" :error="issueText('subject')">
                  <UInput
                    :ref="fields.subject"
                    v-model="current.subject"
                    class="w-full"
                    maxlength="200"
                    @blur="remember('subject', $event)"
                  />
                </UFormField>
                <UFormField :label="t('email.messages.body')" :help="t('email.messages.bodyHelp')" :error="issueText('body')">
                  <UTextarea
                    :ref="fields.body"
                    v-model="current.body"
                    class="w-full font-mono"
                    :rows="12"
                    autoresize
                    maxlength="10000"
                    @blur="remember('body', $event)"
                  />
                </UFormField>

                <section class="flex flex-col gap-2" data-testid="email-message-placeholders">
                  <h3 id="email-placeholders" class="text-sm font-medium text-highlighted">
                    {{ t('email.messages.placeholders') }}
                  </h3>
                  <p class="text-xs text-muted">
                    {{ t('email.messages.placeholdersHelp') }}
                  </p>
                  <ul class="flex flex-col gap-1" aria-labelledby="email-placeholders">
                    <li v-for="placeholder in template.placeholders" :key="placeholder.name" class="flex flex-wrap items-center gap-2 text-sm">
                      <UButton
                        :label="`{${placeholder.name}}`"
                        size="xs"
                        color="neutral"
                        variant="outline"
                        class="font-mono"
                        :aria-label="t('email.messages.insert', { name: placeholder.name })"
                        @click="insert(placeholder.name)"
                      />
                      <span>{{ t(`email.messages.placeholderNames.${placeholder.name}`) }}</span>
                      <UBadge
                        v-if="placeholder.required"
                        color="warning"
                        variant="subtle"
                        size="sm"
                        :label="t('email.messages.required')"
                      />
                    </li>
                  </ul>
                </section>

                <div class="flex flex-wrap gap-2">
                  <UButton
                    :label="t('email.messages.sendTest')"
                    color="neutral"
                    variant="outline"
                    icon="i-lucide-send"
                    :loading="testing"
                    :disabled="issues.length > 0"
                    @click="sendTest"
                  />
                  <UButton
                    v-if="shown?.edited"
                    :label="t('email.messages.reset')"
                    color="neutral"
                    variant="ghost"
                    icon="i-lucide-rotate-ccw"
                    :loading="resetting"
                    :disabled="changedMeanwhile"
                    @click="resetToDefault"
                  />
                </div>
              </div>
            </UPageCard>

            <UPageCard :title="t('email.messages.preview')" :description="t('email.messages.previewHelp')" variant="subtle">
              <div v-if="preview" class="flex flex-col gap-2 text-sm" data-testid="email-message-preview">
                <p>
                  <span class="text-muted">{{ t('email.messages.subject') }}:</span>
                  <span class="font-medium text-highlighted" data-testid="email-message-preview-subject">{{ preview.subject }}</span>
                </p>
                <pre class="font-sans whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="email-message-preview-body">{{ preview.body }}</pre>
              </div>
            </UPageCard>
          </AdminFormGrid>
        </template>
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
