import { MODE_ATTRIBUTE, MODE_STORAGE_KEY } from '../mode.ts'
import { MOTION_EVENT, MOTION_STORAGE_KEY } from '../motion.ts'

/*
 * The widgets' behaviour (decision 0017), as custom elements that upgrade the markup the rendering core writes
 * (widgets.ts): one small script for all four frameworks. Each follows ARIA's authoring pattern for its widget, and
 * leaves the markup usable as it is until it upgrades (a dialog's button, the first tab, a menu's button).
 * Disclosures and accordions are `<details>` and need no script.
 */

const focusable = (element: Element | null | undefined): element is HTMLElement => element instanceof HTMLElement

/** The element classes, made when they are defined: `HTMLElement` exists only in a browser, not where pages render on a server. */
function widgetElements() {
/** `shade-dialog`: the button opens the modal dialog (focus moves in and stays in; Escape closes), the close button and a click on the backdrop close it, and focus goes back to the button. */
  class ShadeDialog extends HTMLElement {
    #stop = new AbortController()

    connectedCallback(): void {
      this.#stop = new AbortController()
      const signal = this.#stop.signal
      const opener = this.querySelector(':scope > .shade-dialog__open')
      const dialog = this.querySelector(':scope > dialog')
      if (!(dialog instanceof HTMLDialogElement) || !focusable(opener)) return
      opener.addEventListener('click', () => {
        if (!dialog.open) dialog.showModal()
      }, { signal })
      dialog.querySelector('.shade-dialog__close')?.addEventListener('click', () => dialog.close(), { signal })
      dialog.addEventListener('click', (event) => {
      // A click on the backdrop lands on the dialog itself, outside its box.
        if (event.target !== dialog) return
        const box = dialog.getBoundingClientRect()
        const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
        if (!inside) dialog.close()
      }, { signal })
      dialog.addEventListener('close', () => opener.focus(), { signal })
    }

    disconnectedCallback(): void {
      this.#stop.abort()
    }
  }

  /**
   * `shade-tabs`: shows the tab list (hidden until now, so without script every panel shows) and only the selected
   * tab's panel; a click or the arrow keys, Home and End select a tab and show its panel (automatic activation). On a
   * right-to-left page ArrowLeft moves to the next tab.
   */
  class ShadeTabs extends HTMLElement {
    #stop = new AbortController()

    connectedCallback(): void {
      this.#stop = new AbortController()
      const signal = this.#stop.signal
      const list = this.querySelector(':scope > [role="tablist"]')
      if (!(list instanceof HTMLElement)) return
      const tabs = () => [...list.querySelectorAll(':scope > [role="tab"]')].filter(focusable)
      const select = (tab: HTMLElement, focus: boolean) => {
        for (const other of tabs()) {
          const selected = other === tab
          other.setAttribute('aria-selected', String(selected))
          other.tabIndex = selected ? 0 : -1
          const panel = this.querySelector(`#${CSS.escape(other.getAttribute('aria-controls') ?? '')}`)
          if (panel instanceof HTMLElement) panel.hidden = !selected
        }
        if (focus) tab.focus()
      }
      const present = tabs()
      const selected = present.find(tab => tab.getAttribute('aria-selected') === 'true') ?? present[0]
      if (selected) select(selected, false)
      list.hidden = false
      list.addEventListener('click', (event) => {
        const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null
        if (focusable(tab) && list.contains(tab)) select(tab, false)
      }, { signal })
      list.addEventListener('keydown', (event) => {
        const all = tabs()
        const at = all.indexOf(document.activeElement as HTMLElement)
        if (at === -1 || !(event instanceof KeyboardEvent)) return
        const step = getComputedStyle(list).direction === 'rtl' ? -1 : 1
        const next = { ArrowRight: at + step, ArrowLeft: at - step, Home: 0, End: all.length - 1 }[event.key]
        if (next === undefined) return
        event.preventDefault()
        select(all[(next + all.length) % all.length]!, true)
      }, { signal })
    }

    disconnectedCallback(): void {
      this.#stop.abort()
    }
  }

  /**
   * `shade-menu`: the menu button pattern, for a menu of links. The links are a plain list until this upgrades them: it
   * gives the list and its links their roles, closes it and shows the button.
   */
  class ShadeMenu extends HTMLElement {
    #stop = new AbortController()

    connectedCallback(): void {
      this.#stop = new AbortController()
      const signal = this.#stop.signal
      const button = this.querySelector(':scope > .shade-menu__button')
      const menu = this.querySelector(':scope > .shade-menu__list')
      if (!focusable(button) || !(menu instanceof HTMLElement)) return
      // The links with their roles, given each time, so a link an island adds later gets them too.
      const items = () => {
        for (const item of menu.children) item.setAttribute('role', 'none')
        const links = [...menu.querySelectorAll(':scope > li > a')].filter(focusable)
        for (const link of links) {
          link.setAttribute('role', 'menuitem')
          link.tabIndex = -1
        }
        return links
      }
      menu.setAttribute('role', 'menu')
      items()
      menu.hidden = true
      button.setAttribute('aria-expanded', 'false')
      button.hidden = false
      const open = (focus: 'first' | 'last') => {
        menu.hidden = false
        button.setAttribute('aria-expanded', 'true')
        const all = items()
        all[focus === 'first' ? 0 : all.length - 1]?.focus()
      }
      const close = (returnFocus: boolean) => {
        if (menu.hidden) return
        menu.hidden = true
        button.setAttribute('aria-expanded', 'false')
        if (returnFocus) button.focus()
      }
      button.addEventListener('click', () => (menu.hidden ? open('first') : close(true)), { signal })
      button.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          open(event.key === 'ArrowDown' ? 'first' : 'last')
        }
      }, { signal })
      menu.addEventListener('keydown', (event) => {
        const all = items()
        const at = all.indexOf(document.activeElement as HTMLElement)
        if (event.key === 'Escape') {
          event.preventDefault()
          close(true)
          return
        }
        if (event.key === 'Tab') {
          close(false)
          return
        }
        const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key]
        if (next === undefined || !all.length) return
        event.preventDefault()
        all[(next + all.length) % all.length]!.focus()
      }, { signal })
      document.addEventListener('pointerdown', (event) => {
        if (event.target instanceof Node && !this.contains(event.target)) close(false)
      }, { signal })
    }

    disconnectedCallback(): void {
      this.#stop.abort()
    }
  }

  /**
   * `shade-navigation`: on narrow screens its button opens and closes the menu (`render.css` hides it there while
   * closed); Escape closes it and gives the focus back to the button, and so does a click outside it. The button shows
   * once this upgrades it, so without script the menu simply shows.
   */
  class ShadeNavigation extends HTMLElement {
    #stop = new AbortController()

    connectedCallback(): void {
      this.#stop = new AbortController()
      const signal = this.#stop.signal
      const button = this.querySelector(':scope > .shade-navigation__toggle')
      if (!focusable(button)) return
      button.hidden = false
      this.classList.add('shade-navigation--scripted')
      const setOpen = (open: boolean) => {
        button.setAttribute('aria-expanded', String(open))
        this.classList.toggle('shade-navigation--open', open)
      }
      button.addEventListener('click', () => setOpen(button.getAttribute('aria-expanded') !== 'true'), { signal })
      this.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && button.getAttribute('aria-expanded') === 'true') {
          setOpen(false)
          button.focus()
        }
      }, { signal })
      document.addEventListener('pointerdown', (event) => {
        if (event.target instanceof Node && !this.contains(event.target)) setOpen(false)
      }, { signal })
    }

    disconnectedCallback(): void {
      this.#stop.abort()
    }
  }

  /** `shade-year`: the visitor's year, in place of the render's, for a page built last year. */
  class ShadeYear extends HTMLElement {
    connectedCallback(): void {
      const year = String(new Date().getFullYear())
      if (this.textContent !== year) this.textContent = year
    }
  }

  /**
   * `shade-mode-switch`: shows the page's mode (the chosen one, else the setting) with its word and icon, named
   * "Colour mode: Light"; a press picks the other and keeps it.
   */
  class ShadeModeSwitch extends HTMLElement {
    #stop = new AbortController()

    connectedCallback(): void {
      this.#stop = new AbortController()
      const signal = this.#stop.signal
      const button = this.querySelector(':scope > .shade-mode-switch')
      if (!focusable(button)) return
      const root = document.documentElement
      const scheme = window.matchMedia('(prefers-color-scheme: dark)')
      const dark = () => (root.getAttribute(MODE_ATTRIBUTE) ?? (scheme.matches ? 'dark' : 'light')) === 'dark'
      const light = button.querySelector<HTMLElement>(':scope > .shade-mode-switch__light')
      const darkWords = button.querySelector<HTMLElement>(':scope > .shade-mode-switch__dark')
      const label = button.getAttribute('data-label') ?? ''
      const show = () => {
        const isDark = dark()
        if (light) light.hidden = isDark
        if (darkWords) darkWords.hidden = !isDark
        const shown = (isDark ? darkWords : light)?.textContent?.trim() ?? ''
        button.setAttribute('aria-label', label && shown ? `${label}: ${shown}` : label || shown)
      }
      button.hidden = false
      show()
      button.addEventListener('click', () => {
        const mode = dark() ? 'light' : 'dark'
        root.setAttribute(MODE_ATTRIBUTE, mode)
        try {
          localStorage.setItem(MODE_STORAGE_KEY, mode)
        } catch {
          // Storage refused: this page only.
        }
      }, { signal })
      const observer = new MutationObserver(show)
      observer.observe(root, { attributes: true, attributeFilter: [MODE_ATTRIBUTE] })
      signal.addEventListener('abort', () => observer.disconnect())
      scheme.addEventListener('change', show, { signal })
    }

    disconnectedCallback(): void {
      this.#stop.abort()
    }
  }

  /** `shade-pause-motion`: pressed while animations are paused; a press pauses or resumes them all, kept for the next page. */
  class ShadePauseMotion extends HTMLElement {
    #stop = new AbortController()

    connectedCallback(): void {
      this.#stop = new AbortController()
      const signal = this.#stop.signal
      const button = this.querySelector(':scope > .shade-pause-motion')
      if (!focusable(button)) return
      let paused = false
      try {
        paused = localStorage.getItem(MOTION_STORAGE_KEY) === 'paused'
      } catch {
        // Storage refused: not paused.
      }
      const show = () => button.setAttribute('aria-pressed', String(paused))
      button.hidden = false
      show()
      button.addEventListener('click', () => {
        try {
          if (paused) localStorage.removeItem(MOTION_STORAGE_KEY)
          else localStorage.setItem(MOTION_STORAGE_KEY, 'paused')
        } catch {
          // Storage refused: this page only.
        }
        document.dispatchEvent(new CustomEvent(MOTION_EVENT, { detail: { paused: !paused } }))
      }, { signal })
      // Every control on the page follows a press of any one.
      document.addEventListener(MOTION_EVENT, (event) => {
        paused = (event as CustomEvent<{ paused?: unknown }>).detail?.paused === true
        show()
      }, { signal })
    }

    disconnectedCallback(): void {
      this.#stop.abort()
    }
  }

  return [['shade-dialog', ShadeDialog], ['shade-tabs', ShadeTabs], ['shade-menu', ShadeMenu], ['shade-mode-switch', ShadeModeSwitch], ['shade-navigation', ShadeNavigation], ['shade-pause-motion', ShadePauseMotion], ['shade-year', ShadeYear]] as const
}

/** Defines SHADE's widget elements (`shade-dialog`, `shade-tabs`, `shade-menu`, `shade-mode-switch`, `shade-navigation`, `shade-pause-motion`, `shade-year`) once; safe to call again. */
export function defineWidgets(registry: CustomElementRegistry | undefined = globalThis.customElements): void {
  if (!registry) return
  for (const [name, element] of widgetElements()) {
    if (!registry.get(name)) registry.define(name, element)
  }
}
