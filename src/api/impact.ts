// 本项目编码格式：UTF-8（无 BOM）。
// 变更影响分析 API（对齐 backend/app/api/v1/impact.py）
import { apiGet, apiPost } from './index'
import type {
  AnalyzeRequest,
  AnalyzeResult,
  FixHintResult,
  FixPatchApplyRequest,
  FixPatchApplyResult,
  FixPatchGenerateRequest,
  FixPatchGenerateResult,
  ImpactDetail,
  ImpactSummary,
  OrphanRemapItem,
  OrphanRemapResult,
  Page,
  RegressionResult,
} from '@/types'

export function analyzeImpact(payload: AnalyzeRequest): Promise<AnalyzeResult> {
  return apiPost<AnalyzeResult>('/impact/analyze', payload)
}

export function listImpacts(params: { page?: number; page_size?: number } = {}): Promise<Page<ImpactSummary>> {
  return apiGet<Page<ImpactSummary>>('/impact', { params })
}

export function getImpactDetail(analysisId: number): Promise<ImpactDetail> {
  return apiGet<ImpactDetail>(`/impact/${analysisId}`)
}

export function triggerRegression(analysisId: number): Promise<RegressionResult> {
  return apiPost<RegressionResult>(`/impact/${analysisId}/regression`)
}

export function generateFixHints(analysisId: number): Promise<FixHintResult> {
  return apiPost<FixHintResult>(`/impact/${analysisId}/fix-hints`, undefined, {
    timeout: 30_000,
  })
}

export function remapOrphans(analysisId: number, items: OrphanRemapItem[]): Promise<OrphanRemapResult> {
  return apiPost<OrphanRemapResult>(`/impact/${analysisId}/remap-orphans`, { items })
}

export function generateFixPatches(
  analysisId: number,
  payload: FixPatchGenerateRequest = {},
): Promise<FixPatchGenerateResult> {
  return apiPost<FixPatchGenerateResult>(`/impact/${analysisId}/fix-patches`, payload, {
    timeout: 90_000,
  })
}

export function applyFixPatches(
  analysisId: number,
  payload: FixPatchApplyRequest,
): Promise<FixPatchApplyResult> {
  return apiPost<FixPatchApplyResult>(`/impact/${analysisId}/fix-patches/apply`, payload)
}
