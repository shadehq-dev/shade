import type { PlainValue } from '@shadestack/expressions'
import type { TreeNode } from '@shadestack/tree'
import { iconSvg } from '../icons.ts'
import { resolvePage, type LibraryComponent, type RenderInput, type RenderResult } from '../resolve.ts'
import type { RenderWords } from '../widgets.ts'
import { bound, el, ex, lit, text, tree } from '../test-helpers.ts'
import contract from './renderer-contract.json' with { type: 'json' }

/*
 * The conformance suite's fixtures (decision 0017): trees with the HTML every renderer must give for them, the core's
 * `pageHtml` and the four frameworks' alike (after `normalizeHtml`). It replaces frontend plan step 10's block parity
 * test for the node tree. Each fixture says what it holds to; XSS and URL fixtures are among them, so a renderer that
 * lets a script, an event handler or a script URL through fails here, whatever its own tests say.
 */

/**
 * The suite's code component (decision 0021), which each renderer's test gives in its own framework: `badge` writes
 * `<div class="badge" data-tone="{props.tone}"><strong>{props.label}</strong>{slot children}</div>`. A code
 * component the frontend doesn't have (`gone`) renders nothing.
 */
export interface Fixture {
  name: string
  /** What it checks, in a sentence. */
  checks: string
  input: RenderInput
  /** What the renderer is given instead of `resolvePage`'s result, when the fixture holds to what a renderer re-checks. */
  tamper?: (result: RenderResult) => RenderResult
  html: string
}

/** What a renderer is given for `fixture`: its input resolved, then tampered with if the fixture says so. */
export const fixtureResult = (fixture: Fixture): RenderResult => {
  const result = resolvePage(fixture.input)
  return fixture.tamper ? fixture.tamper(result) : result
}

/** The icon set's SVG for `mail`, as a real icon node holds it. */
const MAIL = iconSvg('mail')!

const PHOTO = '11111111-1111-4111-8111-111111111111'
const BIKES = '22222222-2222-4222-8222-222222222222'
const media = (id: string) => id === PHOTO
  ? { url: 'https://admin.example/sky.jpg', width: 1200, height: 800, alt: 'The "sky"', variants: [{ url: 'https://admin.example/sky-640.webp', width: 640 }] }
  : id === BIKES
    ? {
        url: 'https://admin.example/bikes.jpg',
        type: 'image/jpeg',
        width: 1600,
        height: 900,
        alt: 'Bikes',
        variants: [
          { url: 'https://admin.example/bikes-800.jpg', width: 800, type: 'image/jpeg' },
          { url: 'https://admin.example/bikes-800.webp', width: 800, type: 'image/webp' },
          { url: 'https://admin.example/bikes-800.avif', width: 800, type: 'image/avif' },
          { url: 'javascript:alert(1)', width: 400, type: 'image/avif' }
        ]
      }
    : undefined

const richText: PlainValue = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Opening <hours>' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Daily', marks: [{ type: 'bold' }] }, { type: 'text', text: ', see ' }, { type: 'text', text: 'the map', marks: [{ type: 'link', attrs: { href: 'https://maps.example', target: '_blank' } }] }, { type: 'hardBreak' }, { type: 'text', text: 'or not', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] },
    { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rope' }] }] }] },
    { type: 'iframe', attrs: { src: 'https://evil.example' }, content: [{ type: 'text', text: 'framed' }] }
  ]
}

const entry = {
  title: '<script>alert("x")</script> & friends',
  intro: 'Plain "quoted" text \' and <b>tags</b>',
  url: 'javascript:alert(1)',
  link: 'https://example.com/a?b=1&c=2',
  count: 3,
  members: false,
  products: [{ id: 'p1', name: 'Rope' }, { id: 'p2', name: 'Sail <XL>' }]
}

const card: LibraryComponent = {
  interface: { props: { title: { type: 'text', required: true } }, slots: { body: {} }, variants: ['plain', 'raised'], root: 'article' },
  tree: tree(el('c-root', 'article', {}, [
    el('c-h', 'h3', {}, [text('c-t', bound('props.title'))]),
    { id: 'c-body', type: 'slot', name: 'body', fallback: [el('c-fb', 'p', {}, [text('c-fbt', 'Nothing here')])] } as TreeNode
  ], { classes: ['card'] })),
  defaults: { title: { en: 'Untitled' } },
  variants: { plain: {}, raised: { classes: ['card--raised'] } }
}

const widget = (id: string, component: string, props: Record<string, unknown> = {}, slots: Record<string, TreeNode[]> = {}): TreeNode => ({ id, type: 'component', component, props, slots } as TreeNode)

/**
 * The site data's words every fixture renders with: German, as a `de.json` in core gives them (batch ES2b), a language
 * no renderer knows, so one that chooses its widgets' words itself fails.
 */
export const CONFORMANCE_WORDS: RenderWords = {
  skipLink: 'Zum Inhalt springen',
  close: 'Schließen',
  navigation: 'Hauptmenü',
  menu: 'Menü',
  colourMode: 'Farbmodus',
  light: 'Hell',
  dark: 'Dunkel',
  pauseMotion: 'Animationen anhalten',
  embed: { notice: 'Dies lädt von {host}, erst wenn Sie es erlauben.', privacy: 'Datenschutzerklärung', load: 'Nur dieses laden', always: 'Immer erlauben: {label}' }
}

const page = (nodes: TreeNode[], input: Partial<RenderInput> = {}): RenderInput => ({ tree: tree(...nodes), locale: 'en', media, words: CONFORMANCE_WORDS, ...input })

export const FIXTURES: readonly Fixture[] = [
  {
    name: 'elements and text',
    checks: 'Elements with their attributes, text escaped, a media library image with its sizes, lists and landmarks.',
    input: page([
      el('main', 'main', {}, [
        el('h1', 'h1', {}, [text('t1', '<script>alert(1)</script> & "quotes" \'too\'')]),
        el('p', 'p', { title: { en: '"><img src=x onerror=alert(1)>' } }, [text('t2', 'Read '), el('a', 'a', { href: '/over-ons?x=1&y=2', rel: 'nofollow' }, [text('t3', 'more')])]),
        el('img', 'img', { src: { mediaId: PHOTO } }),
        el('ul', 'ul', {}, [el('li1', 'li', {}, [text('t4', 'One')]), el('li2', 'li', {}, [text('t5', 'Two')])])
      ], { classes: ['page', 'page--home'] })
    ]),
    html: '<main class="page page--home"><h1>&lt;script&gt;alert(1)&lt;/script&gt; &amp; "quotes" \'too\'</h1><p title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">Read <a href="/over-ons?x=1&amp;y=2" rel="nofollow">more</a></p><img src="https://admin.example/sky.jpg" srcset="https://admin.example/sky-640.webp 640w, https://admin.example/sky.jpg 1200w" sizes="100vw" width="1200" height="800" alt="The &quot;sky&quot;" loading="lazy"><ul><li>One</li><li>Two</li></ul></main>'
  },
  {
    name: 'bindings and URLs',
    checks: 'Bound text and attributes; script, data and protocol-relative URLs refused in every URL place, bound or written in a tree that skipped the save gate.',
    input: page([
      el('h', 'h2', {}, [text('t', bound('entry.title'))]),
      el('p', 'p', {}, [text('t2', bound('entry.intro'))]),
      el('a1', 'a', { href: bound('entry.url') }, [text('t3', 'bound script URL')]),
      el('a2', 'a', { href: bound('entry.link') }, [text('t4', 'bound link')]),
      el('a3', 'a', { href: 'javascript:alert(1)' }, [text('t5', 'stored script URL')]),
      el('a4', 'a', { href: 'jav\tascript:alert(1)' }, [text('t6', 'tab in the scheme')]),
      el('a5', 'a', { href: '//evil.example/x' }, [text('t7', 'another host without a scheme')]),
      el('a6', 'a', { href: 'data:text/html,<script>alert(1)</script>' }, [text('t8', 'data URL')]),
      el('i1', 'img', { src: 'data:image/png;base64,AAAA', alt: { en: 'data image' } }),
      el('i2', 'img', { src: '/uploads/local.png', alt: { en: 'site image' }, width: bound('entry.count') }),
      el('q', 'blockquote', { cite: 'mailto:x@example.com' }, [text('t9', 'quote')])
    ], { entry }),
    html: '<h2>&lt;script&gt;alert("x")&lt;/script&gt; &amp; friends</h2><p>Plain "quoted" text \' and &lt;b&gt;tags&lt;/b&gt;</p><a>bound script URL</a><a href="https://example.com/a?b=1&amp;c=2">bound link</a><a>stored script URL</a><a>tab in the scheme</a><a>another host without a scheme</a><a>data URL</a><img alt="data image"><img src="/uploads/local.png" alt="site image" width="3"><blockquote>quote</blockquote>'
  },
  {
    name: 'conditions and loops',
    checks: 'If keeps only the branch that holds; Each repeats per item with the item in scope, over a list and a data source, and shows its empty branch.',
    input: page([
      { id: 'if', type: 'if', condition: bound('entry.members'), then: [el('s', 'p', {}, [text('t', 'Members only: code 1234')])], else: [el('o', 'p', {}, [text('u', 'Become a member')])] } as TreeNode,
      el('ul', 'ul', {}, [{ id: 'e', type: 'each', source: bound('entry.products'), item: 'product', index: 'position', key: ex('product.id'), children: [el('li', 'li', {}, [text('n', bound('formatNumber(position + 1) + \'. \' + product.name'))])] } as TreeNode]),
      el('ol', 'ol', {}, [{ id: 'e2', type: 'each', source: lit({ source: 'collection:posts', parameters: { limit: 2 } }), item: 'post', key: ex('post.id'), children: [el('pi', 'li', {}, [text('pt', bound('post.title'))])], empty: [el('pe', 'li', {}, [text('pn', 'No posts')])] } as TreeNode]),
      el('ol2', 'ol', {}, [{ id: 'e3', type: 'each', source: lit({ source: 'collection:gone' }), item: 'post', key: ex('post.id'), children: [], empty: [el('pe2', 'li', {}, [text('pn2', 'No posts')])] } as TreeNode])
    ], { entry, sources: source => source.source === 'collection:posts' ? [{ id: 'a', title: 'First' }, { id: 'b', title: 'Second' }] : undefined }),
    html: '<p>Become a member</p><ul><li>1. Rope</li><li>2. Sail &lt;XL&gt;</li></ul><ol><li>First</li><li>Second</li></ol><ol><li>No posts</li></ol>'
  },
  {
    name: 'components',
    checks: 'Component instances with properties, defaults, slots and their fallback, and variant classes on the top element.',
    input: page([
      { id: 'i1', type: 'component', component: 'card', props: { title: bound('first(entry.products).name') }, slots: { body: [el('b', 'p', {}, [text('bt', 'Strong rope')])] } } as TreeNode,
      { id: 'i2', type: 'component', component: 'card', variant: 'raised', classes: ['wide'], props: { title: lit({ en: 'Sails' }) } } as TreeNode,
      { id: 'i3', type: 'component', component: 'card' } as TreeNode
    ], { entry, components: { card } }),
    html: '<article class="card"><h3>Rope</h3><p>Strong rope</p></article><article class="card card--raised wide"><h3>Sails</h3><p>Nothing here</p></article><article class="card"><h3>Untitled</h3><p>Nothing here</p></article>'
  },
  {
    name: 'embed',
    checks: 'A raw HTML embed sanitised into elements: scripts, styles, iframes, forms, event handlers and script URLs removed, the rest kept.',
    input: page([{
      id: 'embed',
      type: 'embed',
      html: '<div class="map"><b>Sky</b> map<img src="https://maps.example/tile.png" alt="Map"><a href="https://maps.example" target="_blank">Open</a></div>'
        + '<style>body{display:none}</style><iframe src="https://evil.example"></iframe><form><input name="q"></form>'
        + '<svg><foreignObject><p>x</p></foreignObject></svg><math><mi>x</mi></math><p style="color:red" class="shade-consent note">Styled</p>'
        + '<a href="data:text/html,x">data</a><img src="http://insecure.example/a.png"><noscript><p title="</noscript><img src=x>">n</p></noscript>'
    } as TreeNode]),
    html: '<div class="map"><b>Sky</b> map<img src="https://maps.example/tile.png" alt="Map"><a href="https://maps.example" target="_blank" rel="noopener noreferrer">Open</a></div><p class="note">Styled</p><a>data</a><img><img>"&gt;n'
  },
  {
    name: 'islands',
    checks: 'A server island rendered with the visitor the caller gives; a client island with its first state, live text and its events\' handler marks; the visitor never in a client island.',
    input: page([
      { id: 'si', type: 'island', render: 'server', children: [el('g', 'p', {}, [text('gt', bound('\'Hello \' + (visitor.name ?? \'guest\')'))])] } as TreeNode,
      {
        id: 'ci',
        type: 'island',
        render: 'client',
        state: { count: { type: 'number', initial: lit(2) }, open: { type: 'boolean', initial: lit(false) } },
        children: [
          el('b', 'button', { 'type': 'button', 'aria-label': { en: 'Add one' } }, [text('bt', bound('\'Count: \' + formatNumber(state.count)'))], { events: [{ on: 'click', actions: [{ action: 'setState', state: 'count', value: ex('state.count + 1') }] }] }),
          el('t', 'button', { type: 'button' }, [text('tt', 'Toggle')], { events: [{ on: 'click', actions: [{ action: 'toggleState', state: 'open' }] }] }),
          { id: 'if', type: 'if', condition: bound('state.open'), then: [el('o', 'p', {}, [text('ot', 'Open')])], else: [el('c', 'p', {}, [text('ct', 'Closed')])] } as TreeNode,
          el('a', 'a', { href: bound('state.count > 1 ? \'/more\' : \'javascript:alert(1)\'') }, [text('at', 'More')]),
          el('v', 'p', {}, [text('vt', bound('visitor.name'))])
        ]
      } as TreeNode
    ], { visitor: { name: 'Ada <3' } }),
    html: '<shade-island data-shade-island="si"><p>Hello Ada &lt;3</p></shade-island><shade-island data-shade-island="ci"><button type="button" aria-label="Add one" data-shade-on="0">Count: 2</button><button type="button" data-shade-on="1">Toggle</button><p>Closed</p><a href="/more">More</a><p></p></shade-island>'
  },
  {
    name: 'edit mode',
    checks: 'Every element marked with its node id, the component instances around it and its local style key; nothing else changes.',
    input: page([
      el('s', 'section', {}, [el('h', 'h2', {}, [text('t', 'Title')]), { id: 'i1', type: 'component', component: 'card', props: { title: lit({ en: 'In edit mode' }) } } as TreeNode, { id: 'e', type: 'embed', html: '<p>Embedded</p>' } as TreeNode])
    ], { components: { card }, edit: true }),
    html: '<section data-shade-style="page:s" data-shade-interaction="page:s" data-shade-node="s"><h2 data-shade-style="page:h" data-shade-interaction="page:h" data-shade-node="h">Title</h2><article class="card" data-shade-style="component:card:c-root" data-shade-interaction="component:card:c-root" data-shade-node="c-root" data-shade-instance="i1"><h3 data-shade-style="component:card:c-h" data-shade-interaction="component:card:c-h" data-shade-node="c-h" data-shade-instance="i1">In edit mode</h3><p data-shade-style="component:card:c-fb" data-shade-interaction="component:card:c-fb" data-shade-node="c-fb" data-shade-instance="i1">Nothing here</p></article><p data-shade-node="e">Embedded</p></section>'
  },
  {
    name: 'interaction markers',
    checks: 'The nodes interactions start from or animate carry their tree id and node id, inside a component by its own tree id; no other element does (decision 0015, editor plan C7).',
    input: page([
      el('s', 'section', {}, [el('h', 'h2', {}, [text('t', 'Title')]), { id: 'i1', type: 'component', component: 'card', props: { title: lit({ en: 'Moving' }) } } as TreeNode])
    ], { components: { card }, interactionNodes: { 'page': { h: true }, 'component:card': { 'c-root': true } } }),
    html: '<section><h2 data-shade-interaction="page:h">Title</h2><article class="card" data-shade-interaction="component:card:c-root"><h3>Moving</h3><p>Nothing here</p></article></section>'
  },
  {
    name: 'code components',
    checks: 'A code component rendered by the frontend\'s own component with its properties (a binding evaluated, text and attributes escaped) and its slot\'s content; one the frontend lacks renders nothing.',
    input: page([
      el('s', 'section', {}, [
        { id: 'b', type: 'component', component: 'badge', props: { label: bound('first(entry.products).name'), tone: lit('<b>"info"') }, slots: { children: [el('p', 'p', {}, [text('pt', 'Inside')])] } } as TreeNode,
        { id: 'g', type: 'component', component: 'gone' } as TreeNode
      ])
    ], { entry, codeComponents: ['badge', 'gone'] }),
    html: '<section><div class="badge" data-tone="&lt;b&gt;&quot;info&quot;"><strong>Rope</strong><p>Inside</p></div></section>'
  },
  {
    name: 'code components in edit mode',
    checks: 'In edit mode a code component stands in a shade-code wrapper with its node\'s markers, and its slot\'s content is marked as the rest.',
    input: page([
      el('s', 'section', {}, [{ id: 'b', type: 'component', component: 'badge', props: { label: lit('New'), tone: lit('info') }, slots: { children: [el('p', 'p', {}, [text('pt', 'Inside')])] } } as TreeNode])
    ], { codeComponents: ['badge'], edit: true }),
    html: '<section data-shade-style="page:s" data-shade-interaction="page:s" data-shade-node="s"><shade-code data-shade-node="b"><div class="badge" data-tone="info"><strong>New</strong><p data-shade-style="page:p" data-shade-interaction="page:p" data-shade-node="p">Inside</p></div></shade-code></section>'
  },
  {
    name: 'languages',
    checks: 'Texts and translatable attributes in the page\'s language, the default language where one is missing.',
    input: page([el('p', 'p', { title: { nl: 'Titel', en: 'Title' } }, [text('t', { nl: 'Welkom', en: 'Welcome' }), el('b', 'b', {}, [text('t2', { en: 'English only' })])])], { locale: 'nl', defaultLocale: 'en' }),
    html: '<p title="Titel">Welkom<b>English only</b></p>'
  },
  {
    name: 'form controls',
    checks: 'Boolean attributes, values and options written the same by every framework.',
    input: page([
      el('f', 'form', { novalidate: true }, [
        el('l', 'label', { for: 'q' }, [text('lt', 'Search')]),
        el('q', 'input', { id: 'q', type: 'search', name: 'query', value: 'rope', required: true }),
        el('c', 'input', { type: 'checkbox', name: 'stock', checked: true, disabled: true }),
        el('s', 'select', { name: 'size' }, [el('o1', 'option', { value: 's' }, [text('o1t', 'Small')]), el('o2', 'option', { value: 'l', selected: true }, [text('o2t', 'Large')])]),
        el('d', 'details', { open: true }, [el('su', 'summary', {}, [text('st', 'More')]), text('dt', 'Details')])
      ])
    ]),
    html: '<form novalidate><label for="q">Search</label><input id="q" type="search" name="query" value="rope" required><input type="checkbox" name="stock" checked disabled><select name="size"><option value="s">Small</option><option value="l" selected>Large</option></select><details open><summary>More</summary>Details</details></form>'
  },
  {
    name: 'bound properties',
    checks: 'A bound property holds to its declared type: a dialog level bound to markup gives the default heading, never a tag of its own; a choice outside its choices gives its default.',
    input: page([
      widget('dlg', 'shade:dialog', { label: lit({ en: 'Terms' }), title: lit({ en: 'Our terms' }), level: bound('entry.level') }, { content: [el('dp', 'p', {}, [text('dpt', 'Be kind.')])] }),
      { id: 'i1', type: 'component', component: 'badge', props: { tone: bound('entry.level'), count: bound('entry.title') } } as TreeNode
    ], {
      entry: { ...entry, level: '1><img src=x onerror=alert(1)>' },
      components: {
        badge: {
          interface: { props: { tone: { type: 'choice', choices: ['calm', 'loud'] }, count: { type: 'number' } }, slots: {} },
          tree: tree(el('b-root', 'span', { 'data-tone': bound('props.tone') }, [text('b-t', bound('formatNumber(props.count)'))])),
          defaults: { tone: 'calm' }
        }
      }
    }),
    html: '<shade-dialog class="shade-dialog"><button type="button" class="shade-dialog__open" aria-haspopup="dialog" aria-controls="shade:page:1">Terms</button><dialog id="shade:page:1" class="shade-dialog__dialog" aria-labelledby="shade:page:1-title"><div class="shade-dialog__header"><h2 id="shade:page:1-title" class="shade-dialog__title">Our terms</h2><button type="button" class="shade-dialog__close">Schließen</button></div><div class="shade-dialog__body"><p>Be kind.</p></div></dialog></shade-dialog><span data-tone="calm">0</span>'
  },
  {
    name: 'embed nesting',
    checks: 'An embed gives only elements a browser builds as they are, so every framework hydrates them: a link in a link and a block in a paragraph unwrapped or closed, table cells in the row group and row a browser adds, an embed in a paragraph phrasing only.',
    input: page([
      { id: 'e1', type: 'embed', html: '<a href="/a">one <a href="/b">two</a> three</a><p>Intro<div>Block</div></p><table> <td>a</td><td>b</td></table><ul> stray <li>x<li>y</ul>' } as TreeNode,
      el('p', 'p', {}, [text('pt', 'Inline: '), { id: 'e2', type: 'embed', html: '<div><b>bold</b> text</div>' } as TreeNode])
    ]),
    html: '<a href="/a">one two three</a><p>Intro</p><div>Block</div><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table><ul><li>x</li><li>y</li></ul><p>Inline: <b>bold</b> text</p>'
  },
  {
    name: 'rich text',
    checks: 'Rich text from its schema\'s nodes and marks only: blocks where blocks may stand, texts and marks with line breaks in a paragraph; script links and unknown nodes left out, text escaped.',
    input: page([
      el('d', 'div', {}, [text('t1', bound('entry.body'))]),
      el('p', 'p', {}, [text('t2', bound('entry.body'))])
    ], { entry: { body: richText } }),
    html: '<div><h2>Opening &lt;hours&gt;</h2><p><strong>Daily</strong>, see <a href="https://maps.example" target="_blank" rel="noopener noreferrer">the map</a><br>or not</p><ol><li><p>Rope</p></li></ol>framed</div><p>Opening &lt;hours&gt;<br><strong>Daily</strong>, see <a href="https://maps.example" target="_blank" rel="noopener noreferrer">the map</a><br>or not<br>Rope<br>framed</p>'
  },
  {
    name: 'images',
    checks: 'A media library image\'s other formats in a picture with its sizes, the dimensions and alt text from the library, and an image without alt text written as decorative.',
    input: page([
      el('i1', 'img', { src: { mediaId: BIKES }, sizes: '(min-width: 60rem) 50vw, 100vw' }),
      el('i2', 'img', { src: '/uploads/line.png' }),
      widget('skip', 'shade:skip-link')
    ]),
    html: '<picture><source type="image/avif" srcset="https://admin.example/bikes-800.avif 800w" sizes="(min-width: 60rem) 50vw, 100vw"><source type="image/webp" srcset="https://admin.example/bikes-800.webp 800w" sizes="(min-width: 60rem) 50vw, 100vw"><img src="https://admin.example/bikes.jpg" sizes="(min-width: 60rem) 50vw, 100vw" srcset="https://admin.example/bikes-800.jpg 800w, https://admin.example/bikes.jpg 1600w" width="1600" height="900" alt="Bikes" loading="lazy"></picture><img src="/uploads/line.png" alt=""><a class="shade-skip-link" href="#main">Zum Inhalt springen</a>'
  },
  {
    name: 'navigation',
    checks: 'A site\'s navigation: a labelled nav around its content, and a button that opens it on narrow screens, hidden until the script upgrades it.',
    input: page([widget('nav', 'shade:navigation', { label: lit({ en: 'Main' }) }, { items: [el('ul', 'ul', {}, [el('li', 'li', {}, [el('a', 'a', { href: '/about' }, [text('t', 'About')])])])] })]),
    html: '<shade-navigation class="shade-navigation"><button type="button" class="shade-navigation__toggle" aria-expanded="false" aria-controls="shade:page:1" hidden>Menü</button><nav id="shade:page:1" class="shade-navigation__nav" aria-label="Main"><div class="shade-navigation__content"><ul><li><a href="/about">About</a></li></ul></div></nav></shade-navigation>'
  },
  {
    name: 'consent embed',
    checks: 'An outside frame behind its consent category (decision 0018 point 6): its title, the host it loads from, the provider\'s privacy statement and the two buttons, with the frame\'s address and title in data attributes and its shape as a class; an address outside the category\'s hosts, or a category no plugin has, renders nothing.',
    input: page([
      widget('v', 'shade:embed', { category: lit('videos.youtube'), url: lit({ en: 'https://www.youtube-nocookie.com/embed/abc?start=5&a="b"' }), title: lit({ en: 'Our <shop> in 2 minutes' }), ratio: lit('4:3') }),
      widget('x', 'shade:embed', { category: lit('videos.youtube'), url: lit({ en: 'https://evil.example.org/embed/abc' }), title: lit({ en: 'Elsewhere' }) }),
      widget('y', 'shade:embed', { category: lit('gone.video'), url: lit({ en: 'https://www.youtube-nocookie.com/embed/abc' }), title: lit({ en: 'Gone' }) })
    ], { consent: [{ key: 'videos.youtube', label: 'YouTube & clips', hosts: ['https://www.youtube-nocookie.com'], privacyUrl: 'https://policies.google.com/privacy' }] }),
    html: '<div class="shade-embed shade-embed--4x3" data-shade-embed="videos.youtube" data-shade-embed-src="https://www.youtube-nocookie.com/embed/abc?start=5&amp;a=&quot;b&quot;" data-shade-embed-title="Our &lt;shop&gt; in 2 minutes"><div class="shade-embed__facade"><p class="shade-embed__title">Our &lt;shop&gt; in 2 minutes</p><p class="shade-embed__notice">Dies lädt von www.youtube-nocookie.com, erst wenn Sie es erlauben.</p><p class="shade-embed__privacy"><a href="https://policies.google.com/privacy" rel="noopener noreferrer" target="_blank">Datenschutzerklärung</a></p><div class="shade-embed__actions"><button type="button" class="shade-embed__button" data-shade-embed-load="">Nur dieses laden</button><button type="button" class="shade-embed__button" data-shade-embed-always="">Immer erlauben: YouTube &amp; clips</button></div></div></div>'
  },
  {
    name: 'year',
    checks: 'This year as the render\'s, in the site\'s time zone (already 2031 in Amsterdam half an hour before New Year in UTC), in the element the script updates.',
    input: page([el('c', 'p', {}, [text('t', '© '), widget('y', 'shade:year', {}), text('t2', ' Voorbeeld')])], { now: new Date('2030-12-31T23:30:00Z'), timeZone: 'Europe/Amsterdam' }),
    html: '<p>© <shade-year>2031</shade-year> Voorbeeld</p>'
  },
  {
    name: 'icons',
    checks: 'A Lucide icon as the icon set\'s own SVG: decorative, hidden from screen readers, or named by its label (escaped); an unknown name renders nothing.',
    input: page([
      widget('ic1', 'shade:icon', { name: lit('mail') }),
      widget('ic2', 'shade:icon', { name: lit('i-lucide-mail'), label: lit({ en: 'Mail & more' }) }),
      widget('ic3', 'shade:icon', { name: lit('no-such-icon') })
    ]),
    html: '<shade-icon><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="1em" height="1em" class="shade-icon" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="m22 7l-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect width="20" height="16" x="2" y="4" rx="2"/></g></svg></shade-icon><shade-icon><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="1em" height="1em" class="shade-icon" role="img" aria-label="Mail &amp; more"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="m22 7l-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect width="20" height="16" x="2" y="4" rx="2"/></g></svg></shade-icon>'
  },
  {
    name: 'widgets',
    checks: 'SHADE\'s accessible widgets: disclosure, exclusive accordion, tabs, dialog and menu, with their roles, states and relations; every tab panel and menu link shown until the widget script upgrades them.',
    input: page([
      widget('acc', 'shade:accordion', { exclusive: lit(true) }, {
        items: [
          widget('d1', 'shade:disclosure', { summary: lit({ en: 'Opening hours' }), open: lit(true) }, { content: [el('p1', 'p', {}, [text('p1t', '9 to 5')])] }),
          widget('d2', 'shade:disclosure', { summary: lit({ en: 'Prices' }) }, { content: [el('p2', 'p', {}, [text('p2t', 'Ask us')])] })
        ]
      }),
      widget('tabs', 'shade:tabs', { label: lit({ en: 'Seasons' }) }, {
        tabs: [
          widget('tab1', 'shade:tab', { label: lit({ en: 'Summer' }) }, { content: [text('s1', 'Sun')] }),
          widget('tab2', 'shade:tab', { label: lit({ en: 'Winter' }) }, { content: [text('s2', 'Snow')] })
        ]
      }),
      widget('dlg', 'shade:dialog', { label: lit({ en: 'Terms' }), title: lit({ en: 'Our terms' }), level: lit('3') }, { content: [el('dp', 'p', {}, [text('dpt', 'Be kind.')])] }),
      widget('menu', 'shade:menu', { label: lit({ en: 'Account' }) }, {
        items: [
          widget('m1', 'shade:menu-item', { label: lit({ en: 'Orders' }), link: lit({ kind: 'url', url: '/account/orders' }) }),
          widget('m2', 'shade:menu-item', { label: lit({ en: 'Help' }), link: lit({ kind: 'url', url: 'https://help.example', newTab: true }) })
        ]
      })
    ]),
    html: '<div class="shade-accordion"><details class="shade-disclosure" name="shade:page:1" open><summary class="shade-disclosure__summary">Opening hours</summary><div class="shade-disclosure__content"><p>9 to 5</p></div></details><details class="shade-disclosure" name="shade:page:1"><summary class="shade-disclosure__summary">Prices</summary><div class="shade-disclosure__content"><p>Ask us</p></div></details></div><shade-tabs class="shade-tabs"><div role="tablist" class="shade-tabs__list" aria-label="Seasons" hidden><button type="button" role="tab" id="shade:page:2-tab-1" class="shade-tabs__tab" aria-controls="shade:page:2-panel-1" aria-selected="true" tabindex="0">Summer</button><button type="button" role="tab" id="shade:page:2-tab-2" class="shade-tabs__tab" aria-controls="shade:page:2-panel-2" aria-selected="false" tabindex="-1">Winter</button></div><div role="tabpanel" id="shade:page:2-panel-1" class="shade-tabs__panel" aria-labelledby="shade:page:2-tab-1" tabindex="0">Sun</div><div role="tabpanel" id="shade:page:2-panel-2" class="shade-tabs__panel" aria-labelledby="shade:page:2-tab-2" tabindex="0">Snow</div></shade-tabs><shade-dialog class="shade-dialog"><button type="button" class="shade-dialog__open" aria-haspopup="dialog" aria-controls="shade:page:3">Terms</button><dialog id="shade:page:3" class="shade-dialog__dialog" aria-labelledby="shade:page:3-title"><div class="shade-dialog__header"><h3 id="shade:page:3-title" class="shade-dialog__title">Our terms</h3><button type="button" class="shade-dialog__close">Schließen</button></div><div class="shade-dialog__body"><p>Be kind.</p></div></dialog></shade-dialog><shade-menu class="shade-menu"><button type="button" id="shade:page:4-button" class="shade-menu__button" aria-haspopup="menu" aria-expanded="false" aria-controls="shade:page:4-menu" hidden>Account</button><ul id="shade:page:4-menu" class="shade-menu__list" aria-labelledby="shade:page:4-button"><li><a class="shade-menu__item" href="/account/orders">Orders</a></li><li><a class="shade-menu__item" href="https://help.example" target="_blank" rel="noopener noreferrer">Help</a></li></ul></shade-menu>'
  },
  {
    name: 'a result tampered with',
    checks: 'What reaches a renderer from somewhere other than resolvePage (a cache, a framework\'s page data, a bug): an icon that isn\'t the icon set\'s SVG and an element whose tag runs or loads something are left out; the real icon stays.',
    input: page([el('p', 'p', {}, [text('t', 'Hi')])]),
    tamper: result => ({
      ...result,
      nodes: [
        ...result.nodes,
        { kind: 'icon', name: 'mail', svg: '<img src=x onerror=alert(1)>', attributes: {} },
        { kind: 'icon', name: 'mail', svg: `${MAIL}<script>alert(1)</script>`, attributes: {} },
        { kind: 'element', tag: 'script', attributes: {}, children: [{ kind: 'text', text: 'alert(1)' }] },
        { kind: 'element', tag: 'iframe', attributes: { src: 'https://evil.example' }, children: [] },
        { kind: 'icon', name: 'mail', svg: MAIL, attributes: {} }
      ]
    }),
    html: `<p>Hi</p><shade-icon>${MAIL}</shade-icon>`
  },
  // What the accessibility checker assumes a renderer renders (decision 0016, its B4 contract; review rendering 10): each
  // renderer is held to it here. Not the layout's `main`, which wraps a page in the site's layout, not in a renderer.
  ...contractFixtures()
]

/**
 * A static page's deferred server islands (decision 0017), for Next, Nuxt and SvelteKit (Astro's are `server:defer`'s):
 * resolve `input` (it asks for `serverIslands: 'defer'`), seal it with `sealServerIslands(result,
 * CONFORMANCE_ISLAND_SECRET)` and render it: after `withoutTokens` and `normalizeHtml`, the page is `html` (each
 * placeholder's sealed payload written as `…`). Then the island route, given each placeholder's payload in turn
 * (`deferredIslands`), answers each visitor's `answers` (null: nobody signed in) in order, and refuses a payload
 * with one character changed.
 */
export interface DeferredFixture {
  name: string
  checks: string
  input: RenderInput
  html: string
  answers: { visitor: Record<string, string> | null, html: string[] }[]
}

/** The island secret the deferred fixtures are sealed with (a test value, never a site's). */
export const CONFORMANCE_ISLAND_SECRET = 'conformance-island-secret-for-tests-only'

/** HTML with each placeholder's sealed payload (`data-shade-defer`) written as `…`: a fresh seal differs every time. */
export const withoutTokens = (html: string): string => html.replace(/data-shade-defer="[^"]*"/g, 'data-shade-defer="…"')

export const DEFERRED_FIXTURES: readonly DeferredFixture[] = [{
  name: 'deferred server islands',
  checks: 'A static page\'s server islands as empty placeholders holding their sealed payload (inside an element too), the rest of the page as it is; the island route\'s answer for a signed-in visitor and for nobody, both branches of the condition kept off the page.',
  input: page([
    el('h', 'header', {}, [
      { id: 'greet', type: 'island', render: 'server', children: [{ id: 'if', type: 'if', condition: bound('visitor.signedIn'), then: [el('w', 'p', {}, [text('wt', bound('\'Welcome back, \' + (visitor.name ?? \'friend\')'))])], else: [el('s', 'a', { href: '/account' }, [text('st', 'Sign in')])] }] } as TreeNode
    ]),
    el('p', 'p', {}, [text('pt', 'For everyone')]),
    { id: 'mine', type: 'island', render: 'server', children: [{ id: 'if2', type: 'if', condition: bound('visitor.signedIn'), then: [el('b', 'a', { href: '/bookings' }, [text('bt', 'My bookings')])], else: [] }] } as TreeNode
  ], { serverIslands: 'defer' }),
  html: '<header><shade-island data-shade-defer="…" data-shade-island="greet"></shade-island></header><p>For everyone</p><shade-island data-shade-defer="…" data-shade-island="mine"></shade-island>',
  answers: [
    { visitor: { name: 'Sam <3', email: 'sam@example.com' }, html: ['<p>Welcome back, Sam &lt;3</p>', '<a href="/bookings">My bookings</a>'] },
    { visitor: null, html: ['<a href="/account">Sign in</a>', ''] }
  ]
}]
interface ContractCase {
  name: string
  page: TreeNode[]
  components: Record<string, TreeNode[]>
  interfaces: Record<string, unknown>
  defaults?: Record<string, Record<string, unknown>>
  main?: boolean
  html: string
  /** Where a renderer's HTML rightly differs from what the checker builds (`rendererNote` says why). */
  rendererHtml?: string
}

function contractFixtures(): Fixture[] {
  // Kept: a JSON import widens the trees' literal types (`type: string`); the file is the accessibility checker's own
  // contract, held to it by the checker's tests.
  return (contract.cases as unknown as ContractCase[]).filter(item => !item.main).map(item => ({
    name: `accessibility contract: ${item.name}`,
    checks: 'What the accessibility checker assumes a renderer renders of components, slots and their classes (decision 0016).',
    input: page(item.page, {
      components: Object.fromEntries(Object.entries(item.components).map(([name, nodes]) => [name, {
        tree: tree(...nodes),
        interface: item.interfaces[name] as LibraryComponent['interface'],
        defaults: (item.defaults?.[name] ?? {}) as LibraryComponent['defaults']
      }]))
    }),
    html: item.rendererHtml ?? item.html
  }))
}
