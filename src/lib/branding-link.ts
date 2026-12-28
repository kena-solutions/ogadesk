// The link behind "Powered by OgaDesk". The tags say which surface sent the visitor.

export type BrandingSource = 'email' | 'unsubscribe' | 'form'

export const brandingUrl = (source: BrandingSource, siteUrl: string): string => `${siteUrl}/?utm_source=${source}&utm_medium=powered_by`
