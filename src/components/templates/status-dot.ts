import type { SmsTemplate } from '@/lib/templates/sms-templates';

/** The coloured dot next to an email or SMS template's status. */
export const STATUS_DOT: Record<SmsTemplate['status'], string> = { ready: 'bg-emerald-500', review: 'bg-amber-500', blocked: 'bg-red-500' };
