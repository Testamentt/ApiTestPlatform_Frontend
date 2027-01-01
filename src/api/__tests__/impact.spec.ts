// 本项目编码格式：UTF-8（无 BOM）。
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/index', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

import { apiGet, apiPost } from '@/api/index'
import {
  analyzeImpact,
  applyFixPatches,
  generateFixHints,
  generateFixPatches,
  getImpactDetail,
  listImpacts,
  remapOrphans,
  triggerRegression,
} from '@/api/impact'

describe('impact API 端点契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('analyzeImpact POST /impact/analyze 透传版本对比载荷', () => {
    const payload = {
      document: { openapi: '3.0.3', paths: {} },
      old_version: 'v1.0',
      new_version: 'v2.0',
    }
    analyzeImpact(payload)
    expect(apiPost).toHaveBeenCalledWith('/impact/analyze', payload)
  })

  it('listImpacts GET /impact 支持缺省与显式分页参数', () => {
    listImpacts()
    expect(apiGet).toHaveBeenCalledWith('/impact', { params: {} })

    listImpacts({ page: 2, page_size: 10 })
    expect(apiGet).toHaveBeenCalledWith('/impact', { params: { page: 2, page_size: 10 } })
  })

  it('getImpactDetail GET /impact/{id}', () => {
    getImpactDetail(15)
    expect(apiGet).toHaveBeenCalledWith('/impact/15')
  })

  it('triggerRegression POST /impact/{id}/regression', () => {
    triggerRegression(15)
    expect(apiPost).toHaveBeenCalledWith('/impact/15/regression')
  })

  it('generateFixHints POST /impact/{id}/fix-hints 配置 30s 超时', () => {
    generateFixHints(15)
    expect(apiPost).toHaveBeenCalledWith('/impact/15/fix-hints', undefined, { timeout: 30_000 })
  })

  it('remapOrphans POST /impact/{id}/remap-orphans 以 { items } 包装迁移列表', () => {
    const items = [
      { case_id: 1, old_operation_id: 'old_op', new_operation_id: 'new_op' },
      { case_id: 2, new_operation_id: 'new_op_2' },
    ]
    remapOrphans(15, items)
    expect(apiPost).toHaveBeenCalledWith('/impact/15/remap-orphans', { items })
  })

  it('generateFixPatches POST /impact/{id}/fix-patches 配置 90s 超时并默认空对象', () => {
    generateFixPatches(15)
    expect(apiPost).toHaveBeenCalledWith('/impact/15/fix-patches', {}, { timeout: 90_000 })

    const payload = { case_ids: [1, 2], include_regression_context: true, force_regenerate: true }
    generateFixPatches(15, payload)
    expect(apiPost).toHaveBeenCalledWith('/impact/15/fix-patches', payload, { timeout: 90_000 })
  })

  it('applyFixPatches POST /impact/{id}/fix-patches/apply 透传应用模式与用例列表', () => {
    const payload = { case_ids: [3, 4], mode: 'clone_as_draft' as const }
    applyFixPatches(15, payload)
    expect(apiPost).toHaveBeenCalledWith('/impact/15/fix-patches/apply', payload)
  })
})
