// 本项目编码格式：UTF-8（无 BOM）。
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/index', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

import { apiGet, apiPost } from '@/api/index'
import { createGeneration, getGeneration } from '@/api/generate'

describe('generate API 端点契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('createGeneration POST /generate 透传 OpenAPI 文档与触发选项', () => {
    const payload = {
      document: { openapi: '3.0.3', paths: {} },
      operation_ids: ['list_tickets', 'create_order'],
      force_full: false,
    }
    createGeneration(payload)
    expect(apiPost).toHaveBeenCalledWith('/generate', payload)
  })

  it('createGeneration 支持仅传 document 的默认触发方式', () => {
    const payload = { document: { openapi: '3.0.3', paths: {} } }
    createGeneration(payload)
    expect(apiPost).toHaveBeenCalledWith('/generate', payload)
  })

  it('getGeneration GET /generate/{id}', () => {
    getGeneration(42)
    expect(apiGet).toHaveBeenCalledWith('/generate/42')
  })
})
