// 本项目编码格式：UTF-8（无 BOM）。
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/index', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))

import { apiGet, apiPost } from '@/api/index'
import { getApiVersionDetail, listApiVersions, parseSwagger } from '@/api/parse'

describe('parse API 端点契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('parseSwagger POST /parse 将空版本归一化为 null', () => {
    const doc = { openapi: '3.0.3', paths: {} }
    parseSwagger(doc, 'v1.2')
    expect(apiPost).toHaveBeenCalledWith('/parse', { document: doc, version: 'v1.2' })

    parseSwagger(doc)
    expect(apiPost).toHaveBeenCalledWith('/parse', { document: doc, version: null })

    parseSwagger(doc, '')
    expect(apiPost).toHaveBeenCalledWith('/parse', { document: doc, version: null })

    parseSwagger(doc, null)
    expect(apiPost).toHaveBeenCalledWith('/parse', { document: doc, version: null })
  })

  it('listApiVersions GET /parse/versions 支持缺省与显式分页参数', () => {
    listApiVersions()
    expect(apiGet).toHaveBeenCalledWith('/parse/versions', { params: {} })

    listApiVersions({ page: 1, page_size: 20 })
    expect(apiGet).toHaveBeenCalledWith('/parse/versions', { params: { page: 1, page_size: 20 } })
  })

  it('getApiVersionDetail 对含特殊字符的版本号执行 URL 编码', () => {
    getApiVersionDetail('v1/beta?tag=rc#1')
    expect(apiGet).toHaveBeenCalledWith('/parse/versions/v1%2Fbeta%3Ftag%3Drc%231')
  })
})
