import type { FontKey, SocialNetwork } from '@/lib/templates/blocks'

/** A workspace's brand: what the editor's logo, social and colour pickers start from, and what the AI writer is told. */
export interface Brand {
  website: string
  name: string
  logoUrl: string
  /** #rrggbb, first is the main brand colour. */
  colors: string[]
  headingFont: FontKey
  bodyFont: FontKey
  social: { network: SocialNetwork; url: string }[]
}

export const MAX_BRAND_COLORS = 8
export const EMPTY_BRAND: Brand = { website: '', name: '', logoUrl: '', colors: [], headingFont: 'sans', bodyFont: 'sans', social: [] }
