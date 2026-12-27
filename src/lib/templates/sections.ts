import { newBlock, newId, type Block } from './blocks'

// Ready-made groups of blocks for the editor's Sections tab. Brand-neutral; the words use our own variables
// and are meant to be replaced.

export interface SectionDef {
  id: string
  /** EmailEditor message key for its name. */
  label: 'sectionHeader' | 'sectionHero' | 'sectionProduct' | 'sectionAnnouncement' | 'sectionFooter'
  build: () => Block[]
}

const make = <T extends Block['type']>(type: T, patch: Record<string, unknown> = {}): Block => ({ ...newBlock(type), ...patch }) as Block

export const SECTIONS: SectionDef[] = [
  {
    id: 'header',
    label: 'sectionHeader',
    build: () => [make('logo', { width: 25 }), make('navigation', { items: [{ label: 'Home', url: 'https://' }, { label: 'Shop', url: 'https://' }, { label: 'Contact', url: 'https://' }] }), make('divider')],
  },
  {
    id: 'hero',
    label: 'sectionHero',
    build: () => [make('image'), make('title', { text: 'Something new is here', align: 'center' }), make('text', { text: 'Hi {{first_name | default: "there"}}, tell your customers what you are announcing and why it matters to them.', align: 'center' }), make('button', { label: 'Learn more', align: 'center' })],
  },
  {
    id: 'product',
    label: 'sectionProduct',
    build: () => [make('title', { text: 'Featured product', level: 2 }), make('product'), make('spacer', { height: 16 })],
  },
  {
    id: 'announcement',
    label: 'sectionAnnouncement',
    build: () => [make('title', { text: 'An update for you', level: 2 }), make('text', { text: 'Share one clear message here, in two or three sentences.' }), make('divider')],
  },
  {
    id: 'footer',
    label: 'sectionFooter',
    build: () => [make('divider'), make('social', { items: [{ network: 'facebook', url: 'https://' }, { network: 'instagram', url: 'https://' }, { network: 'x', url: 'https://' }] }), make('text', { text: 'You are receiving this because you are a customer of ours.', align: 'center', size: 12 })],
  },
]

/** The same blocks with fresh ids, so one section or saved item can be dropped in more than once. */
export const withNewIds = (blocks: Block[]): Block[] => blocks.map((b) => ({ ...structuredClone(b), id: newId() }) as Block)
