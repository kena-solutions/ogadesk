import {
  BadgeCheck,
  Clock,
  Coins,
  CreditCard,
  Globe,
  Inbox,
  KeyRound,
  LayoutGrid,
  Link2,
  Mail,
  MessageSquare,
  Palette,
  PlugZap,
  Shield,
  Table2,
  Tags,
  User,
  UsersRound,
  Webhook,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/**
 * Settings information architecture for the redesigned page.
 *
 * The flat tab strip became a grouped left rail with a new Overview
 * landing. The URL query param stays `?tab=` (deep-linkable, and it
 * keeps the existing links in sidebar.tsx / header.tsx working) - we
 * just map the old values onto the new sections.
 */
export const SETTINGS_SECTIONS = [
  'overview',
  'profile',
  'billing',
  'security',
  'appearance',
  'language',
  'timezone',
  'whatsapp',
  'email',
  'sms',
  'branding',
  'domains',
  'quick-replies',
  'inbox',
  'fields',
  'tables',
  'deals',
  'members',
  'api',
  'webhooks',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const DEFAULT_SECTION: SettingsSection = 'overview';

/** Rail grouping. `adminOnly` items are hidden for non-admins. */
export interface SectionMeta {
  id: SettingsSection;
  label: string;
  icon: LucideIcon;
  group: 'top' | 'account' | 'workspace';
}

export const SECTION_META: Record<SettingsSection, SectionMeta> = {
  overview: { id: 'overview', label: 'Overview', icon: LayoutGrid, group: 'top' },
  profile: { id: 'profile', label: 'Your profile', icon: User, group: 'account' },
  billing: { id: 'billing', label: 'Billing & plan', icon: CreditCard, group: 'account' },
  security: { id: 'security', label: 'Login & security', icon: Shield, group: 'account' },
  appearance: { id: 'appearance', label: 'Appearance', icon: Palette, group: 'account' },
  language: { id: 'language', label: 'Language', icon: Globe, group: 'account' },
  timezone: { id: 'timezone', label: 'Time zone', icon: Clock, group: 'account' },
  whatsapp: { id: 'whatsapp', label: 'WhatsApp', icon: PlugZap, group: 'workspace' },
  email: { id: 'email', label: 'Email', icon: Mail, group: 'workspace' },
  sms: { id: 'sms', label: 'SMS', icon: MessageSquare, group: 'workspace' },
  branding: { id: 'branding', label: 'Branding', icon: BadgeCheck, group: 'workspace' },
  domains: { id: 'domains', label: 'Domains', icon: Link2, group: 'workspace' },
  'quick-replies': { id: 'quick-replies', label: 'Quick replies', icon: Zap, group: 'workspace' },
  inbox: { id: 'inbox', label: 'Inbox', icon: Inbox, group: 'workspace' },
  fields: { id: 'fields', label: 'Fields & tags', icon: Tags, group: 'workspace' },
  tables: { id: 'tables', label: 'Custom tables', icon: Table2, group: 'workspace' },
  deals: { id: 'deals', label: 'Deals & currency', icon: Coins, group: 'workspace' },
  members: { id: 'members', label: 'Team members', icon: UsersRound, group: 'workspace' },
  api: { id: 'api', label: 'API & MCP', icon: KeyRound, group: 'workspace' },
  webhooks: { id: 'webhooks', label: 'Webhooks', icon: Webhook, group: 'workspace' },
};

export const RAIL_GROUPS: { label: string | null; group: SectionMeta['group'] }[] = [
  { label: null, group: 'top' },
  { label: 'Account', group: 'account' },
  { label: 'Workspace', group: 'workspace' },
];

function isSection(value: string | null): value is SettingsSection {
  return !!value && (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

/**
 * Resolve a raw `?tab=` value to a section. Legacy tabs from the old
 * flat layout collapse onto their new home (Tags + Custom fields → the
 * merged "Fields & tags" section). Anything unknown falls back to the
 * Overview landing.
 */
export function resolveSection(raw: string | null): SettingsSection {
  if (raw === 'tags' || raw === 'custom-fields') return 'fields';
  // MCP used to have its own page; it now lives with the API keys.
  if (raw === 'mcp') return 'api';
  if (isSection(raw)) return raw;
  return DEFAULT_SECTION;
}

/**
 * Channel settings only show to workspaces on that channel. Email also stays hidden while channels are
 * still loading, so it never flashes up for people who don't use it.
 */
export function sectionShown(section: SettingsSection, channels: readonly string[] | null, smsAvailable: boolean | null = null): boolean {
  if (section === 'whatsapp') return !channels || channels.includes('whatsapp');
  if (section === 'email') return !!channels?.includes('email');
  // SMS is offered by the platform and by the owner's country; the answer comes with the channels.
  if (section === 'sms') return smsAvailable === true;
  return true;
}
