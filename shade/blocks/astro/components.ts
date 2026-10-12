import Account from './blocks/Account.astro'
import Cards from './blocks/Cards.astro'
import Download from './blocks/Download.astro'
import Column from './blocks/Column.astro'
import Columns from './blocks/Columns.astro'
import Cta from './blocks/Cta.astro'
import Faq from './blocks/Faq.astro'
import Features from './blocks/Features.astro'
import Form from './blocks/Form.astro'
import Grid from './blocks/Grid.astro'
import Hero from './blocks/Hero.astro'
import List from './blocks/List.astro'
import RichText from './blocks/RichText.astro'
import Search from './blocks/Search.astro'
import Section from './blocks/Section.astro'
import Spacer from './blocks/Spacer.astro'
import LanguageSwitcher from './blocks/LanguageSwitcher.astro'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AstroComponent = (props: any) => any

/**
 * Block type → Astro component. Every registered block type needs an entry; modules add theirs
 * through the module loader (phase 07).
 */
export const blockComponents: Record<string, AstroComponent> = {
  'hero': Hero,
  'rich-text': RichText,
  'cta': Cta,
  'features': Features,
  'faq': Faq,
  'form': Form,
  'section': Section,
  'columns': Columns,
  'column': Column,
  'grid': Grid,
  'cards': Cards,
  'download': Download,
  'account': Account,
  'list': List,
  'search': Search,
  'language-switcher': LanguageSwitcher,
  'spacer': Spacer
}

/**
 * Adds module block components (the site calls this in src/modules.ts before rendering).
 * Throws when a type already has a component.
 */
export function registerBlockComponents(components: Record<string, AstroComponent>): void {
  for (const [type, component] of Object.entries(components)) {
    if (blockComponents[type]) throw new Error(`Block component "${type}" is already registered`)
    blockComponents[type] = component
  }
}
