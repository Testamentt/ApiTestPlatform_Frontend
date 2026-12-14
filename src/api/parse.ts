// 本项目编码格式：UTF-8（无 BOM）。
// OpenAPI 解析与版本快照 API（对齐 backend/app/api/v1/parse.py）
import { apiGet, apiPost } from './index'
import type { ApiVersionDetail, ApiVersionSummary, Page, ParseResult } from '@/types'

export function parseSwagger(
  document: Record<string, unknown>,
  version?: string | null,
): Promise<ParseResult> {
  return apiPost<ParseResult>('/parse', { document, version: version || null })
}

export function listApiVersions(params: { page?: number; page_size?: number } = {}): Promise<Page<ApiVersionSummary>> {
  return apiGet<Page<ApiVersionSummary>>('/parse/versions', { params })
}

export function getApiVersionDetail(version: string): Promise<ApiVersionDetail> {
  return apiGet<ApiVersionDetail>(`/parse/versions/${encodeURIComponent(version)}`)
}
