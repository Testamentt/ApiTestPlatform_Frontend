// 本项目编码格式：UTF-8（无 BOM）。
import { beforeEach, describe, expect, it, vi } from 'vitest'

// why：验证 cases API 模块的端点契约（URL + 方法 + 参数），用 mock 替换 api/index 快捷方法，
// 不发起真实网络请求（单测不依赖外部服务）。
vi.mock('@/api/index', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
}))

import { apiDelete, apiGet, apiPost, apiPut } from '@/api/index'
import {
  archiveCase,
  batchArchiveCases,
  batchConfirmCases,
  batchDeleteCases,
  confirmCase,
  createCase,
  deleteCase,
  getCase,
  listCases,
  updateCase,
} from '@/api/cases'

describe('cases API 端点契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('listCases 透传分页与过滤参数', () => {
    listCases({ status: 'draft', page_size: 1 })
    expect(apiGet).toHaveBeenCalledWith('/cases', { params: { status: 'draft', page_size: 1 } })
  })

  it('listCases 无过滤时只带空 params', () => {
    listCases()
    expect(apiGet).toHaveBeenCalledWith('/cases', { params: {} })
  })

  it('createCase POST /cases 且携带 operation_id', () => {
    createCase({ name: 'booking-tickets', method: 'GET', path: '/tickets', operation_id: 'booking_tickets' })
    expect(apiPost).toHaveBeenCalledWith('/cases', expect.objectContaining({ operation_id: 'booking_tickets' }))
  })

  it('getCase GET /cases/{id}', () => {
    getCase(3)
    expect(apiGet).toHaveBeenCalledWith('/cases/3')
  })

  it('updateCase PUT /cases/{id}', () => {
    updateCase(3, { name: 'renamed' })
    expect(apiPut).toHaveBeenCalledWith('/cases/3', { name: 'renamed' })
  })

  it('deleteCase DELETE /cases/{id}', () => {
    deleteCase(3)
    expect(apiDelete).toHaveBeenCalledWith('/cases/3')
  })

  it('confirmCase POST confirm 且携带 reviewer（人工审核闸门）', () => {
    confirmCase(3, 'alice')
    expect(apiPost).toHaveBeenCalledWith('/cases/3/confirm', { reviewer: 'alice' })
  })

  it('archiveCase POST /cases/{id}/archive', () => {
    archiveCase(3)
    expect(apiPost).toHaveBeenCalledWith('/cases/3/archive')
  })

  it('batchConfirmCases POST /cases/batch/confirm 携带 case_ids 与 reviewer', () => {
    batchConfirmCases([1, 2, 3], 'alice')
    expect(apiPost).toHaveBeenCalledWith('/cases/batch/confirm', {
      case_ids: [1, 2, 3],
      reviewer: 'alice',
    })
  })

  it('batchArchiveCases POST /cases/batch/archive 携带 case_ids', () => {
    batchArchiveCases([4, 5])
    expect(apiPost).toHaveBeenCalledWith('/cases/batch/archive', { case_ids: [4, 5] })
  })

  it('batchDeleteCases POST /cases/batch/delete 携带 case_ids', () => {
    batchDeleteCases([6, 7])
    expect(apiPost).toHaveBeenCalledWith('/cases/batch/delete', { case_ids: [6, 7] })
  })
})
