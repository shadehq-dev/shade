/*
 * The SVG an uploaded image may be (`@shadestack/svg`): an allow-list of elements, each with the attributes it takes.
 * Its own package, without dependencies, so core can check uploads without the website editor's packages; the HTML
 * allow-list of element nodes is `@shadestack/tree/html`. An element node never is an `svg` (the tree refuses it); an
 * SVG file in the media library is checked against this list on upload by core's strict XML reader (`checkSvg`,
 * shade/modules/media/media/server/svg.ts), which refuses the file, never rewrites it.
 *
 * Names are case-sensitive, as XML is: `viewBox`, `linearGradient`, `stdDeviation`. Nothing here may load or run
 * anything: no `script`, `foreignObject`, `iframe`, `embed`, `object`, `a`, `cursor`, `font-face` or `color-profile`,
 * no `on…` attributes, and `href` only to a fragment of the same file (or, on `image` and `feImage`, a PNG, JPEG or
 * WebP picture inside it), which the reader checks with the values (`SVG_LINK_ATTRIBUTES`).
 */

/** The SVG namespace: the root and every element must be in it. */
export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
/** The XLink namespace, for `xlink:href` (SVG 1.1 files). */
export const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink'

/** Attributes in the `xml` namespace an element may have (`xml:base` is not one: it would move every link). */
export const SVG_XML_ATTRIBUTES: ReadonlySet<string> = new Set(['xml:space', 'xml:lang'])

/** Attributes every element takes: identity, accessibility and transforms. `data-*` attributes are allowed too. */
export const SVG_GLOBAL_ATTRIBUTES: ReadonlySet<string> = new Set([
  'id', 'class', 'style', 'lang', 'tabindex', 'transform',
  'role', 'aria-label', 'aria-labelledby', 'aria-describedby', 'aria-hidden', 'focusable',
  'requiredFeatures', 'systemLanguage'
])

/** The presentation attributes (SVG 2, chapter 6), on every element, as a browser applies them. Their values are CSS. */
export const SVG_PRESENTATION_ATTRIBUTES: ReadonlySet<string> = new Set([
  'alignment-baseline', 'baseline-shift', 'clip', 'clip-path', 'clip-rule', 'color', 'color-interpolation',
  'color-interpolation-filters', 'color-rendering', 'direction', 'display', 'dominant-baseline', 'enable-background',
  'fill', 'fill-opacity', 'fill-rule', 'filter', 'flood-color', 'flood-opacity', 'font', 'font-family', 'font-size',
  'font-size-adjust', 'font-stretch', 'font-style', 'font-variant', 'font-weight', 'glyph-orientation-horizontal',
  'glyph-orientation-vertical', 'image-rendering', 'isolation', 'kerning', 'letter-spacing', 'lighting-color', 'marker',
  'marker-end', 'marker-mid', 'marker-start', 'mask', 'mask-type', 'mix-blend-mode', 'opacity', 'overflow',
  'paint-order', 'pointer-events', 'shape-rendering', 'stop-color', 'stop-opacity', 'stroke', 'stroke-dasharray',
  'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-opacity', 'stroke-width',
  'text-anchor', 'text-decoration', 'text-rendering', 'transform-origin', 'unicode-bidi', 'vector-effect',
  'visibility', 'word-spacing', 'writing-mode'
])

/** The attributes that link (`href`, and `xlink:href` as SVG 1.1 wrote it): to a `#fragment` of the same file only. */
export const SVG_LINK_ATTRIBUTES: ReadonlySet<string> = new Set(['href', 'xlink:href'])

/** The elements whose link may also be a picture inside the file (`data:image/png|jpeg|webp;base64,…`). */
export const SVG_PICTURE_ELEMENTS: ReadonlySet<string> = new Set(['image', 'feImage'])

/** The animation elements: `attributeName` may not name a link, an event or anything outside the allow-list. */
export const SVG_ANIMATION_ELEMENTS: ReadonlySet<string> = new Set(['animate', 'animateMotion', 'animateTransform', 'set'])

/** Elements whose content is text: `text` and its parts, titles and `style` (whose CSS the reader checks). */
export const SVG_TEXT_ELEMENTS: ReadonlySet<string> = new Set(['text', 'tspan', 'textPath', 'title', 'desc', 'style', 'metadata'])

const link = ['href', 'xlink:href']
const box = ['x', 'y', 'width', 'height']
const length = ['pathLength']
const viewBox = ['viewBox', 'preserveAspectRatio']
const gradient = ['gradientUnits', 'gradientTransform', 'spreadMethod', ...link]
const textPosition = ['x', 'y', 'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust']
const primitive = [...box, 'result', 'in']
const animation = [
  'attributeName', 'attributeType', 'from', 'to', 'by', 'values', 'keyTimes', 'keySplines', 'calcMode', 'dur', 'begin',
  'end', 'repeatCount', 'repeatDur', 'fill', 'additive', 'accumulate', 'restart', 'min', 'max'
]
const transfer = ['type', 'tableValues', 'slope', 'intercept', 'amplitude', 'exponent', 'offset']
const lighting = ['surfaceScale', 'kernelUnitLength', 'lighting-color']

/** Every element an SVG file may have, with its own attributes (on top of the global and presentation ones). */
export const SVG_ELEMENTS: Readonly<Record<string, readonly string[]>> = {
  // Structure.
  svg: [...box, ...viewBox, 'version', 'baseProfile'],
  g: [],
  defs: [],
  symbol: [...box, ...viewBox, 'refX', 'refY'],
  use: [...box, ...link],
  title: [],
  desc: [],
  metadata: [],
  style: ['type', 'media'],
  // Shapes.
  path: ['d', ...length],
  rect: [...box, 'rx', 'ry', ...length],
  circle: ['cx', 'cy', 'r', ...length],
  ellipse: ['cx', 'cy', 'rx', 'ry', ...length],
  line: ['x1', 'y1', 'x2', 'y2', ...length],
  polyline: ['points', ...length],
  polygon: ['points', ...length],
  // Text.
  text: textPosition,
  tspan: textPosition,
  textPath: [...link, 'startOffset', 'method', 'spacing', 'side', 'path', 'textLength', 'lengthAdjust'],
  // Paint servers, clipping, masking and markers.
  linearGradient: ['x1', 'y1', 'x2', 'y2', ...gradient],
  radialGradient: ['cx', 'cy', 'r', 'fx', 'fy', 'fr', ...gradient],
  stop: ['offset'],
  pattern: [...box, ...viewBox, 'patternUnits', 'patternContentUnits', 'patternTransform', ...link],
  clipPath: ['clipPathUnits'],
  mask: [...box, 'maskUnits', 'maskContentUnits'],
  marker: [...viewBox, 'refX', 'refY', 'markerUnits', 'markerWidth', 'markerHeight', 'orient'],
  // Pictures inside the file (a `data:` PNG, JPEG or WebP; Figma exports an image fill this way).
  image: [...box, 'preserveAspectRatio', ...link],
  // Filters.
  filter: [...box, 'filterUnits', 'primitiveUnits'],
  feBlend: [...primitive, 'in2', 'mode'],
  feColorMatrix: [...primitive, 'type', 'values'],
  feComponentTransfer: primitive,
  feComposite: [...primitive, 'in2', 'operator', 'k1', 'k2', 'k3', 'k4'],
  feConvolveMatrix: [...primitive, 'order', 'kernelMatrix', 'divisor', 'bias', 'targetX', 'targetY', 'edgeMode', 'kernelUnitLength', 'preserveAlpha'],
  feDiffuseLighting: [...primitive, ...lighting, 'diffuseConstant'],
  feDisplacementMap: [...primitive, 'in2', 'scale', 'xChannelSelector', 'yChannelSelector'],
  feDistantLight: ['azimuth', 'elevation'],
  feDropShadow: [...primitive, 'dx', 'dy', 'stdDeviation'],
  feFlood: primitive,
  feFuncA: transfer,
  feFuncB: transfer,
  feFuncG: transfer,
  feFuncR: transfer,
  feGaussianBlur: [...primitive, 'stdDeviation', 'edgeMode'],
  feImage: [...primitive, 'preserveAspectRatio', ...link],
  feMerge: primitive,
  feMergeNode: ['in'],
  feMorphology: [...primitive, 'operator', 'radius'],
  feOffset: [...primitive, 'dx', 'dy'],
  fePointLight: ['x', 'y', 'z'],
  feSpecularLighting: [...primitive, ...lighting, 'specularConstant', 'specularExponent'],
  feSpotLight: ['x', 'y', 'z', 'pointsAtX', 'pointsAtY', 'pointsAtZ', 'specularExponent', 'limitingConeAngle'],
  feTile: primitive,
  feTurbulence: [...primitive, 'baseFrequency', 'numOctaves', 'seed', 'stitchTiles', 'type'],
  // Animation (SMIL): only of the attributes a drawing's elements take, never of a link, an event or another
  // animation's controls (the reader checks `attributeName`, and refuses an animation inside an animation or a `style`).
  animate: animation,
  animateMotion: [...animation, 'path', 'keyPoints', 'rotate', 'origin'],
  animateTransform: [...animation, 'type'],
  set: ['attributeName', 'attributeType', 'to', 'begin', 'dur', 'end', 'repeatCount', 'repeatDur', 'fill', 'restart', 'min', 'max'],
  mpath: link
}

/** Whether `element` (an allowed element) may have the attribute `name` (as written, `xlink:href` with its prefix). */
export function svgAttributeAllowed(element: string, name: string): boolean {
  if (SVG_GLOBAL_ATTRIBUTES.has(name) || SVG_PRESENTATION_ATTRIBUTES.has(name) || SVG_XML_ATTRIBUTES.has(name)) return true
  if (/^data-[a-z0-9][a-z0-9._-]*$/.test(name)) return true
  return Object.hasOwn(SVG_ELEMENTS, element) && SVG_ELEMENTS[element]!.includes(name)
}

/**
 * What an animation may never change, though some element takes it: an animation's own controls (`attributeName`,
 * `begin`, `values`…) and a `style` element's `type` and `media`. `type` goes for every element, `feColorMatrix`'s too:
 * the name alone doesn't say which element an animation points at.
 */
const NOT_ANIMATABLE: ReadonlySet<string> = new Set([...animation, 'keyPoints', 'origin', 'type', 'media'])

/** Every attribute name a drawing's elements may have: what an animation may change (less the links and `style`). */
export function svgAnimatableAttribute(name: string): boolean {
  if (SVG_LINK_ATTRIBUTES.has(name) || name === 'style' || name.includes(':') || /^on/i.test(name)) return false
  if (SVG_PRESENTATION_ATTRIBUTES.has(name) || name === 'transform' || name === 'class') return true
  return !NOT_ANIMATABLE.has(name) && Object.values(SVG_ELEMENTS).some(attributes => attributes.includes(name))
}
