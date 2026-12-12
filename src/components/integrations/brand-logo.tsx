import { CreditCard, Globe, Hash, KeyRound, MessageCircle, Phone, Plug, Send, ShoppingCart, Sparkles, Table2, Video, Webhook, Building2, Users } from 'lucide-react'

import { BRAND_ICONS } from '@/lib/integrations/brand-icons'
import type { CatalogItem, FallbackIcon } from '@/lib/integrations/catalog'
import { cn } from '@/lib/utils'

const FALLBACKS: Record<FallbackIcon, typeof Plug> = {
  chat: MessageCircle,
  card: CreditCard,
  plug: Plug,
  globe: Globe,
  webhook: Webhook,
  key: KeyRound,
  phone: Phone,
  video: Video,
  sparkles: Sparkles,
  sheet: Table2,
  hash: Hash,
  building: Building2,
  cart: ShoppingCart,
  send: Send,
  users: Users,
}

/** The integration's own mark in its brand colour (simple-icons data), or a tinted generic icon when there is none. */
export function BrandLogo({ item, className }: { item: Pick<CatalogItem, 'brand' | 'fallback' | 'color' | 'name'>; className?: string }) {
  const brand = item.brand ? BRAND_ICONS[item.brand] : undefined
  if (brand) {
    return (
      <svg role="img" aria-label={item.name} viewBox="0 0 24 24" className={cn('size-6', className)} fill={`#${brand.hex}`}>
        <path d={brand.path} />
      </svg>
    )
  }
  const Icon = FALLBACKS[item.fallback ?? 'plug']
  return <Icon aria-label={item.name} className={cn('size-6', className)} style={item.color ? { color: `#${item.color}` } : undefined} />
}

/** The rounded tile the logo sits in on cards and detail headers. */
export function LogoTile({ item, size = 'md' }: { item: Pick<CatalogItem, 'brand' | 'fallback' | 'color' | 'name'>; size?: 'md' | 'lg' }) {
  return (
    <span className={cn('bg-muted/60 flex shrink-0 items-center justify-center rounded-xl', size === 'lg' ? 'size-14' : 'size-11')}>
      <BrandLogo item={item} className={size === 'lg' ? 'size-8' : 'size-6'} />
    </span>
  )
}
