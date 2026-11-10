import { ancestors, descendants, directElements, MAX_COMPARISONS } from './branches.ts'
import { show, type RuleContext } from './context.ts'
import { quote } from './report.ts'
import type { RenderedElement } from './render.ts'
import { attributeText, contentName, elementName, inLanguage, isEmpty, isHidden, literal, MAYBE, NO, perLanguage, YES, type Language } from './text.ts'
import type { Presence } from './branches.ts'

/*
 * Content: images need alt text or are marked decorative; links, buttons and form fields need an accessible name;
 * what answers a click is a button or a link with an href; nothing hidden from screen readers takes focus; videos
 * have captions. Each name is computed per language, as each
 * language's page shows it, and through every branch: a link whose only text is in an If is empty when the condition
 * is false.
 *
 * An image is **decorative** when its alt text is empty (`alt=""`, HTML's own way to say so): screen readers skip it.
 * An image with no `alt` at all is an error, so leaving it out is never taken for "decorative".
 */

/** Whether a boolean attribute is set (present, and not known to be false). */
export function isSet(element: RenderedElement, name: string): boolean {
  const value = element.attributes.get(name)
  return !!value && !(value.known && value.value === false)
}

/** Whether an element takes keyboard focus: a link with an `href`, a form control, a summary, media with controls, or `tabindex="0"`. */
export function isFocusable(element: RenderedElement): boolean {
  if (element.synthetic) return false
  const tabindex = element.attributes.get('tabindex')
  if (tabindex?.known && tabindex.value === -1) return false
  if (tabindex) return true
  switch (element.tag) {
    case 'a': return element.attributes.has('href')
    case 'button':
    case 'select':
    case 'textarea': return !isSet(element, 'disabled')
    case 'input': return literal(element, 'type') !== 'hidden' && !isSet(element, 'disabled')
    case 'summary': return true
    case 'audio':
    case 'video': return isSet(element, 'controls')
    default: return false
  }
}

const insideHidden = (element: RenderedElement): boolean => isHidden(element) || ancestors(element).some(isHidden)

/** Alt texts that name a file or say only "image" (in English or Dutch). */
const FILE_NAME = /\.(jpe?g|png|gif|webp|avif|svg|bmp|tiff?|heic)$/i
const CAMERA_NAME = /^(img|dsc|dscn|pxl|pict?)[_-]?\d+/i
const PLACEHOLDER = /^(img|image|picture|photo|foto|afbeelding|plaatje|graphic|icon|logo|banner)[\s_-]*\d*$/i

function checkImages(context: RuleContext): void {
  const { page, reporter, languages } = context
  for (const image of page.elements) {
    if (image.synthetic || image.tag !== 'img') continue
    if (!image.attributes.has('alt')) {
      reporter.add('image-alt', image, 'This image has no alt text: describe what it shows, or mark it decorative (an empty alt text) if it adds nothing to the text around it')
      continue
    }
    const texts = languages.map(language => ({ language, text: attributeText(image, 'alt', language) }))
    const known = texts.filter((entry): entry is { language: Language, text: string } => typeof entry.text === 'string')
    const empty = known.filter(entry => entry.text.trim() === '')
    const filled = known.filter(entry => entry.text.trim() !== '')
    if (empty.length && filled.length) {
      for (const { language } of empty) {
        reporter.add('image-alt-language', image, `This image's alt text is empty${inLanguage(language)} but not in ${filled.map(entry => entry.language.code).join(', ')}: it is decorative on one page and described on another. Give it alt text in every language, or none`, { language: language.code ?? undefined })
      }
    }
    for (const { language, text } of filled) {
      const trimmed = text.trim()
      if (FILE_NAME.test(trimmed) || CAMERA_NAME.test(trimmed) || PLACEHOLDER.test(trimmed)) {
        reporter.add('image-alt-text', image, `The alt text ${quote(trimmed)} names the file, not what the image shows: describe the image instead${inLanguage(languages.length > 1 ? language : null)}`, { language: languages.length > 1 ? language.code ?? undefined : undefined })
      }
    }
  }
}

type Kind = 'link' | 'button'

/** What a link or button is called in messages, and the rules for it. */
const KINDS: Record<Kind, { name: 'link-name' | 'button-name', empty: 'link-empty' | 'button-empty', fix: string }> = {
  link: { name: 'link-name', empty: 'link-empty', fix: 'Give it text that says where it goes, an image inside it alt text, or an aria-label' },
  button: { name: 'button-name', empty: 'button-empty', fix: 'Give it text that says what it does, an image inside it alt text, or an aria-label' }
}

/** Events that make an element a control someone operates (decision 0014's events). */
const CONTROL_EVENTS = new Set(['click', 'keydown'])

/** An `<a>` without an href that answers a click or a key: it acts as a button, but a keyboard can't reach it. */
export const isLinkWithoutHref = (element: RenderedElement): boolean =>
  !element.synthetic && element.tag === 'a' && !element.attributes.has('href') && element.events.some(event => CONTROL_EVENTS.has(event))

/** Whether an element is a link or a button for the naming rules, and what names it besides its content. */
function kindOf(element: RenderedElement): { kind: Kind, value?: boolean, defaultName?: boolean } | null {
  if (element.synthetic) return null
  switch (element.tag) {
    // An <a> that answers a click without an href acts as a button: named as one (and `control-keyboard` refuses it).
    case 'a': return element.attributes.has('href') ? { kind: 'link' } : isLinkWithoutHref(element) ? { kind: 'button' } : null
    case 'button':
    case 'summary': return { kind: 'button' }
    case 'input': {
      const type = literal(element, 'type')
      if (type === 'submit' || type === 'reset') return { kind: 'button', value: true, defaultName: true }
      if (type === 'button') return { kind: 'button', value: true }
      return null
    }
    default: return null
  }
}

function checkNames(context: RuleContext): void {
  const { page, reporter, languages } = context
  for (const element of page.elements) {
    const kind = kindOf(element)
    if (!kind || insideHidden(element)) continue
    const rules = KINDS[kind.kind]
    const what = element.tag === 'input' ? `<input type="${literal(element, 'type')}">` : show(element.tag)
    // Nothing in it at all (no content, no value), rather than content that gives no name.
    const empty = kind.value ? !element.attributes.has('value') && !kind.defaultName : isEmpty(element.children)
    perLanguage(languages, (language) => {
      let name: Presence = elementName(element, page, language, !kind.value)
      if (kind.value && name !== YES) {
        const value = attributeText(element, 'value', language)
        // A submit or reset button without a value has the browser's own name ("Submit"); an empty value has none.
        if (value === undefined ? kind.defaultName : value === null || value.trim() !== '') name = YES
      }
      if (name === NO) {
        return empty
          ? `This ${what} is empty, so screen readers announce it without a name. ${rules.fix}`
          : `This ${what} has no accessible name: its content gives none (an image without alt text, or content hidden with aria-hidden). ${rules.fix}`
      }
      if (name === MAYBE) return `This ${what} has no accessible name in some branches (a condition that is false, a list without items). ${rules.fix}, in every branch`
      return null
    }, (message, language) => reporter.add(empty ? rules.empty : rules.name, element, `${message}${inLanguage(language)}`, { language: language?.code ?? undefined }))
  }
}

function checkKeyboard(context: RuleContext): void {
  const { page, reporter } = context
  for (const element of page.elements) {
    if (!isLinkWithoutHref(element)) continue
    reporter.add('control-keyboard', element, 'This <a> answers a click but has no href, so a keyboard can\'t reach it and screen readers don\'t announce it as a control: make it a <button>, or give it an href if it goes somewhere')
  }
}

const UNLABELLED_INPUTS = new Set(['hidden', 'submit', 'reset', 'button'])

function checkLabels(context: RuleContext): void {
  const { page, reporter, languages } = context
  // The labels pointing at each id, at most `MAX_COMPARISONS` per id (a field has one; more than that is a page built
  // to make this slow, and its duplicate ids are errors anyway).
  const labelsFor = new Map<string, RenderedElement[]>()
  for (const element of page.elements) {
    const target = element.tag === 'label' && !element.synthetic ? literal(element, 'for') : undefined
    if (!target) continue
    let list = labelsFor.get(target)
    if (!list) labelsFor.set(target, list = [])
    if (list.length < MAX_COMPARISONS) list.push(element)
  }
  for (const field of page.elements) {
    if (field.synthetic || !['input', 'select', 'textarea'].includes(field.tag)) continue
    if (field.tag === 'input' && UNLABELLED_INPUTS.has(literal(field, 'type') ?? 'text')) continue
    if (insideHidden(field)) continue
    const id = literal(field, 'id')
    const wrapping = ancestors(field).find(element => element.tag === 'label' && !element.synthetic)
    perLanguage(languages, (language) => {
      let best: Presence = elementName(field, page, language, false)
      for (const label of [...wrapping ? [wrapping] : [], ...id ? labelsFor.get(id) ?? [] : []]) {
        if (best === YES) break
        const name = contentName(label.children, language)
        if (name > best) best = name
      }
      const placeholder = field.attributes.has('placeholder') ? ' A placeholder is not a label: it disappears as soon as someone types.' : ''
      if (best === NO) return `This ${show(field.tag)} has no label: put it in a <label> with text, or point a label at its id with "for".${placeholder}`
      if (best === MAYBE) return `This ${show(field.tag)} has a label only in some branches: give it one in every branch`
      return null
    }, (message, language) => reporter.add('form-label', field, `${message}${inLanguage(language)}`, { language: language?.code ?? undefined }))
  }
}

function checkHiddenFocus(context: RuleContext): void {
  const { page, reporter } = context
  for (const element of page.elements) {
    if (element.synthetic || !isHidden(element) || ancestors(element).some(isHidden)) continue
    const focusable = isFocusable(element) || descendants(element.children).some(node => node.kind === 'element' && isFocusable(node))
    if (focusable) {
      reporter.add('aria-hidden-focus', element, 'This element is hidden from screen readers (aria-hidden), but it or something in it takes keyboard focus, so keyboard users land on something that isn\'t announced. Remove aria-hidden, or the link, button or field from it')
    }
  }
}

function checkMedia(context: RuleContext): void {
  const { page, reporter } = context
  for (const video of page.elements) {
    if (video.synthetic || video.tag !== 'video') continue
    // A track counts only with its file (a WebVTT file from the media library, or its address): without one, nothing is shown.
    const captions = directElements(video.children).some(track => track.tag === 'track' && ['captions', 'subtitles'].includes(literal(track, 'kind') ?? '') && track.attributes.has('src'))
    if (!captions) reporter.add('media-captions', video, 'This video has no captions track: add one (kind captions, with a WebVTT file) unless the video has no speech or sound that matters')
  }
}

export function checkContent(context: RuleContext): void {
  checkImages(context)
  checkNames(context)
  checkKeyboard(context)
  checkLabels(context)
  checkHiddenFocus(context)
  checkMedia(context)
}
