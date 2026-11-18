/*
 * The names a tree's ids and names may never be (decision 0014 point 5), apart from the tag table in `html.ts`, so the
 * islands' runtime checks a bound control name without carrying every tag's rules (`@shadestack/tree/dom-names`).
 */

/*
 * DOM clobbering: an element's `id` becomes a property of `window`, and the `name` of a form, an image or an embed of
 * `document`, where it overrides the real one (`<form name="cookie">` makes `document.cookie` the form). A form
 * control's `name` or `id` overrides the form's own properties (`<input name="action">` makes `form.action` the
 * input, `name="submit"` hides `form.submit()`). Scripts on the page (the renderers' islands and form handling, a
 * site's own code) then read an element where they expect a URL, a string or a method. So ids and names may not be
 * the name of a property of Document, HTMLFormElement or Window, or of what they inherit (Node, Element,
 * EventTarget, Object). Named access is case-sensitive, and so is this list.
 */
const DOM_PROPERTIES = [
  // Object.prototype
  'constructor', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'toString', 'valueOf', 'prototype',
  // EventTarget, Node, Element, HTMLElement
  'addEventListener', 'removeEventListener', 'dispatchEvent', 'attributes', 'children', 'childNodes', 'childElementCount',
  'firstChild', 'lastChild', 'firstElementChild', 'lastElementChild', 'nextSibling', 'previousSibling', 'nextElementSibling',
  'previousElementSibling', 'parentNode', 'parentElement', 'nodeName', 'nodeType', 'nodeValue', 'ownerDocument', 'baseURI',
  'isConnected', 'textContent', 'innerHTML', 'outerHTML', 'innerText', 'outerText', 'appendChild', 'removeChild', 'insertBefore',
  'replaceChild', 'cloneNode', 'contains', 'normalize', 'hasChildNodes', 'getRootNode', 'querySelector', 'querySelectorAll',
  'getAttribute', 'setAttribute', 'removeAttribute', 'hasAttribute', 'toggleAttribute', 'getAttributeNode', 'setAttributeNode',
  'getElementsByTagName', 'getElementsByClassName', 'insertAdjacentHTML', 'insertAdjacentElement', 'insertAdjacentText',
  'className', 'classList', 'id', 'tagName', 'localName', 'namespaceURI', 'prefix', 'slot', 'style', 'dataset', 'shadowRoot',
  'attachShadow', 'append', 'prepend', 'remove', 'before', 'after', 'replaceWith', 'replaceChildren', 'matches', 'closest',
  'focus', 'blur', 'click', 'hidden', 'title', 'lang', 'dir', 'nonce', 'tabIndex', 'accessKey', 'draggable', 'inert',
  'contentEditable', 'isContentEditable', 'offsetParent', 'part', 'setHTMLUnsafe', 'getHTML',
  // HTMLFormElement
  'acceptCharset', 'action', 'autocomplete', 'elements', 'encoding', 'enctype', 'length', 'method', 'name', 'noValidate',
  'target', 'rel', 'relList', 'submit', 'requestSubmit', 'reset', 'checkValidity', 'reportValidity',
  // Document
  'URL', 'documentURI', 'domain', 'cookie', 'referrer', 'location', 'lastModified', 'readyState', 'body', 'head', 'images',
  'embeds', 'plugins', 'links', 'forms', 'scripts', 'anchors', 'applets', 'all', 'currentScript', 'defaultView',
  'documentElement', 'implementation', 'characterSet', 'charset', 'inputEncoding', 'contentType', 'doctype', 'activeElement',
  'designMode', 'open', 'close', 'write', 'writeln', 'execCommand', 'createElement', 'createElementNS', 'createTextNode',
  'createEvent', 'createRange', 'createComment', 'createDocumentFragment', 'createAttribute', 'getElementById',
  'getElementsByName', 'getSelection', 'importNode', 'adoptNode', 'hasFocus', 'fonts', 'styleSheets', 'adoptedStyleSheets',
  'visibilityState', 'fullscreenElement', 'scrollingElement', 'compatMode', 'evaluate', 'timeline',
  // Window. Not `top`: it can't be overridden (unforgeable), and `#top` is the usual back-to-top anchor.
  'window', 'self', 'parent', 'opener', 'frames', 'frameElement', 'document', 'history', 'navigation', 'navigator',
  'origin', 'status', 'closed', 'localStorage', 'sessionStorage', 'indexedDB', 'crypto', 'performance', 'screen', 'alert',
  'confirm', 'prompt', 'print', 'stop', 'postMessage', 'fetch', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
  'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'eval', 'globalThis', 'customElements', 'trustedTypes',
  'isSecureContext', 'crossOriginIsolated', 'caches', 'console', 'external', 'event', 'scheduler', 'cookieStore',
  'innerWidth', 'innerHeight', 'scrollX', 'scrollY', 'scrollTo', 'scrollBy', 'scroll', 'atob', 'btoa', 'structuredClone',
  'getComputedStyle', 'matchMedia', 'visualViewport', 'devicePixelRatio', 'speechSynthesis', 'clientInformation'
]

const DOM_PROPERTY_NAMES: ReadonlySet<string> = new Set(DOM_PROPERTIES)

/** Whether an `id` or `name` would clobber a property of the document, a form or the window (see above). */
export const isDomPropertyName = (value: string): boolean => DOM_PROPERTY_NAMES.has(value)

/** What a bound control `name` must be when rendered: key-shaped, as the forms plugin's field keys are. */
export const BOUND_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** Whether a bound control name may be rendered: key-shaped and never a DOM property's name (no clobbering). */
export const isBoundNameAllowed = (value: string): boolean => value.length <= 64 && BOUND_NAME.test(value) && !isDomPropertyName(value)
