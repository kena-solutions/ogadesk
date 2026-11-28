import { describe, expect, it } from 'vitest'

import { bulkActions } from './bulk-actions'

const names = (r: ReturnType<typeof bulkActions>) => r.menu.map((i) => i.action)

describe('forms list bulk actions', () => {
  it('offers Publish only for non-live forms and Unpublish only for live ones', () => {
    expect(names(bulkActions({ statuses: ['draft', 'paused'], archived: false, canManage: true, canDelete: true }))).toEqual(['publish', 'duplicate'])
    expect(names(bulkActions({ statuses: ['active'], archived: false, canManage: true, canDelete: true }))).toEqual(['unpublish', 'duplicate'])
    expect(names(bulkActions({ statuses: ['active', 'draft'], archived: false, canManage: true, canDelete: true }))).toEqual(['publish', 'unpublish', 'duplicate'])
  })
  it('the red button archives live forms and deletes archived ones', () => {
    expect(bulkActions({ statuses: ['active'], archived: false, canManage: true, canDelete: true }).danger).toEqual({ action: 'archive', enabled: true })
    const archived = bulkActions({ statuses: ['paused'], archived: true, canManage: true, canDelete: true })
    expect(names(archived)).toEqual(['restore'])
    expect(archived.danger).toEqual({ action: 'delete', enabled: true })
  })
  it('respects roles', () => {
    const r = bulkActions({ statuses: ['active'], archived: false, canManage: false, canDelete: false })
    expect(r.menu.every((i) => !i.enabled)).toBe(true)
    expect(r.danger.enabled).toBe(false)
  })
})
