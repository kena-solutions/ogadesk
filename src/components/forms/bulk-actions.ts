// Which bulk actions the Forms list selection bar offers. Pure, so it is tested.

import type { FormStatus } from './row-actions'

export type BulkAction = 'publish' | 'unpublish' | 'duplicate' | 'archive' | 'restore' | 'delete'

export interface BulkActionItem {
  action: BulkAction
  enabled: boolean
}

export interface BulkActionsResult {
  /** Entries for the "Actions" dropdown. */
  menu: BulkActionItem[]
  /** The red button next to it: archive for live forms, delete for archived ones. */
  danger: BulkActionItem
}

export function bulkActions(input: { statuses: FormStatus[]; archived: boolean; canManage: boolean; canDelete: boolean }): BulkActionsResult {
  const { statuses, archived, canManage, canDelete } = input
  if (archived) {
    return {
      menu: [{ action: 'restore', enabled: canManage }],
      danger: { action: 'delete', enabled: canDelete },
    }
  }
  const menu: BulkActionItem[] = []
  // Only offer what would change something for at least one selected form.
  if (statuses.some((s) => s !== 'active')) menu.push({ action: 'publish', enabled: canManage })
  if (statuses.some((s) => s === 'active')) menu.push({ action: 'unpublish', enabled: canManage })
  menu.push({ action: 'duplicate', enabled: canManage })
  return { menu, danger: { action: 'archive', enabled: canDelete } }
}
