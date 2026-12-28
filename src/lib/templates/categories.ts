// Email and SMS templates are either of these; it is a label (it does not change how a template sends).
export type TemplateCategory = 'transactional' | 'marketing'
export const TEMPLATE_CATEGORIES: TemplateCategory[] = ['transactional', 'marketing']
export const categoryOf = (v: unknown): TemplateCategory | undefined => (v === 'transactional' || v === 'marketing' ? v : undefined)

