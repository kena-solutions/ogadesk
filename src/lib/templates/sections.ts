import type { Brand } from '@/lib/brand/types'

import { cloneWithIds } from './block-tree'
import { COLUMN_LAYOUTS, newBlock, type Block, type ColumnLayout } from './blocks'

// Real sections for the editor's Sections tab: ready-made rows of blocks, most of them built from a Columns block.
// Brand-neutral words (our own variables and plain placeholders) meant to be replaced; the logo and social icons come
// from the workspace's brand when it has one.

export const SECTION_GROUPS = ['headers', 'textImages', 'text', 'footers', 'columns'] as const
export type SectionGroup = (typeof SECTION_GROUPS)[number]

export interface SectionDef {
  id: string
  group: SectionGroup
  /** The section's blocks. Fresh ids every call. */
  build: (brand?: Brand | null) => Block[]
}

const make = <T extends Block['type']>(type: T, patch: Record<string, unknown> = {}): Block => ({ ...newBlock(type), ...patch }) as Block
const cols = (layout: ColumnLayout, cells: Block[][], extra: Record<string, unknown> = {}): Block =>
  make('columns', { layout, cells, backgrounds: cells.map(() => ''), ...extra })
const logo = (brand: Brand | null | undefined, patch: Record<string, unknown> = {}) => make('logo', { src: brand?.logoUrl ?? '', width: 40, ...patch })
const social = (brand: Brand | null | undefined, patch: Record<string, unknown> = {}) =>
  make('social', { items: brand?.social.length ? brand.social.map((s) => ({ ...s })) : [{ network: 'facebook', url: '' }, { network: 'instagram', url: '' }, { network: 'linkedin', url: '' }, { network: 'youtube', url: '' }], ...patch })
const LOREM = 'Lorem ipsum dolor sit amet, consetetur sadipscing elitr, sed diam nonumy eirmod tempor invidunt ut labore.'
const title = (text: string, level: 1 | 2 | 3 = 2, align = 'left') => make('title', { text, level, align })
const text = (body: string, align = 'left', size = 16) => make('text', { text: body, align, size })
const button = (label: string, align = 'left') => make('button', { label, align })
const GREY = '#f3f4f6'

export const SECTIONS: SectionDef[] = [
  // ---- Headers
  { id: 'header_center', group: 'headers', build: (b) => [logo(b, { width: 30 }), make('divider')] },
  { id: 'header_social', group: 'headers', build: (b) => [cols('1-2', [[logo(b, { align: 'left' })], [social(b, { align: 'right' })]])] },
  {
    id: 'header_menu',
    group: 'headers',
    build: (b) => [logo(b, { width: 30 }), make('navigation', { items: [{ label: 'Order now', url: 'https://' }, { label: 'Contact us', url: 'https://' }, { label: 'Find a shop', url: 'https://' }] }), make('divider')],
  },
  // ---- Text & images
  { id: 'hero', group: 'textImages', build: () => [make('image'), title('Some title here', 1, 'center'), text(LOREM, 'center'), button('Call to action', 'center')] },
  { id: 'image_left', group: 'textImages', build: () => [cols('2', [[make('image')], [title('Some title here'), text(LOREM, 'left', 15), button('Call to action')]])] },
  { id: 'image_right', group: 'textImages', build: () => [cols('2', [[title('Some title here'), text(LOREM, 'left', 15), button('Call to action')], [make('image')]])] },
  {
    id: 'three_cards',
    group: 'textImages',
    build: () => [cols('3', [0, 1, 2].map(() => [make('image'), title('Some title here', 3), text(LOREM.slice(0, 70) + '.', 'left', 14), button('Call to action')]), { gap: 8 })],
  },
  { id: 'panel', group: 'textImages', build: () => [cols('1', [[title('Some title here', 2, 'center'), text(LOREM, 'center'), button('Call to action', 'center')]], { backgrounds: [GREY] })] },
  // ---- Text
  { id: 'price', group: 'text', build: () => [title('Some title here', 2), text('From 20 EUR', 'left', 14), text(LOREM)] },
  {
    id: 'two_panels',
    group: 'text',
    build: () => [cols('2', [[title('Some title here', 2, 'center'), text(LOREM, 'center', 15)], [title('Some title here', 2, 'center'), text(LOREM, 'center', 15)]], { backgrounds: ['#f3f4f6', '#e5e7eb'] })],
  },
  // ---- Footer & signatures
  {
    id: 'footer_social',
    group: 'footers',
    build: (b) => [cols('1', [[social(b, { align: 'center' }), text(b?.name || 'Business name', 'center', 14), text('00 Street Name, 00000, City', 'center', 13), text('You are receiving this email because you are a customer of ours.', 'center', 12)]], { backgrounds: [GREY] })],
  },
  {
    id: 'footer_split',
    group: 'footers',
    build: (b) => [
      cols('2', [
        [text(b?.name || 'Business name', 'left', 14), text('00 Street Name, 00000, City', 'left', 13), text('contact@example.com', 'left', 13)],
        [make('navigation', { align: 'right', items: [{ label: 'Privacy', url: 'https://' }, { label: 'Contact us', url: 'https://' }] })],
      ], { backgrounds: [GREY, GREY] }),
    ],
  },
  {
    id: 'signature',
    group: 'footers',
    build: () => [cols('1-2', [[make('image', { width: 50 }), text('Anna Smith', 'center', 14)], [text('contact@example.com', 'right', 13), text('+00 000 000 000', 'right', 13), text('00 Street Name, City', 'right', 13)]], { backgrounds: ['#e5e7eb', '#e5e7eb'] })],
  },
  // ---- Empty columns
  ...(Object.keys(COLUMN_LAYOUTS) as ColumnLayout[]).map((layout): SectionDef => ({ id: `cols_${layout}`, group: 'columns', build: () => [cols(layout, COLUMN_LAYOUTS[layout].map(() => []))] })),
]

/** The same blocks with fresh ids (children too), so one section or saved item can be dropped in more than once. */
export const withNewIds = (blocks: Block[]): Block[] => blocks.map(cloneWithIds)
