// 本项目编码格式：UTF-8（无 BOM）。
// 全局类型：镜像后端 Pydantic schema（backend/app/schemas/*）。
// why：前后端契约单一来源在后端；前端按需抽取，避免 any 裸奔。

/** 统一成功响应包装：{code, message, data} */
export interface ApiResponse<T> {
  code: number
  message: string
  data: T
}

/** 统一分页结构 */
export interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

/** 后端校验错误条目（对齐 app/core/exceptions.py format_validation_errors） */
export interface ValidationErrorItem {
  field: string
  message: string
  type?: string
}

/** 业务错误响应（后端 AppError / RequestValidationError 统一格式） */
export interface ApiErrorBody {
  code: string
  message: string
  detail?: string | ValidationErrorItem[] | null
}

// ---------- 状态枚举（对齐 app/models/enums.py） ----------

/** 用例状态 */
export type CaseStatus = 'draft' | 'active' | 'archived'
/** 用例来源 */
export type CaseSource = 'manual' | 'ai' | 'swagger'

/**
 * 用例前置条件类型（对齐 app/models/enums.py CaseType）。
 *
 * why 需要单独一列：不加它时，「期望 401/404 的反向用例」与「期望 200 的正向用例」
 * 在数据上长得一模一样——执行层只会按同一套有效 token 渲染请求。审核人看不出
 * 这条反向断言是设计出来的，会当成脏数据改掉。
 */
export type CaseTypeValue = 'positive' | 'anonymous' | 'invalid_token' | 'missing_resource'
/** 执行/生成任务状态 */
export type TaskStatus = 'pending' | 'running' | 'success' | 'failed'

/** HTTP 方法（对齐 HTTP_METHODS Literal） */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

// ---------- 用例（app/schemas/case.py） ----------

export type StepRole = 'setup' | 'main' | 'teardown'
export type ExtractSource = 'body' | 'header' | 'status_code'

export interface ExtractItem {
  name: string
  source: ExtractSource
  path?: string | null
  required?: boolean
  default?: unknown
}

export interface CaseStep {
  name: string
  role: StepRole
  method: HttpMethod
  path: string
  operation_id?: string | null
  params?: Record<string, unknown> | null
  body?: Record<string, unknown> | unknown[] | null
  expected_status: number
  assertions?: AssertionItem[] | null
  case_type: CaseTypeValue
  headers?: Record<string, string> | null
  extract?: ExtractItem[] | null
  continue_on_failure?: boolean
}

export interface CaseCreate {
  name: string
  method?: HttpMethod | null
  path?: string | null
  operation_id?: string | null
  params?: Record<string, unknown> | null
  body?: Record<string, unknown> | null
  expected_status?: number
  assertions?: AssertionItem[] | null
  /** 缺省时后端按 positive 落库（与加列前的存量行为一致） */
  case_type?: CaseTypeValue
  steps?: CaseStep[] | null
}

export interface CaseUpdate {
  name?: string
  method?: HttpMethod
  path?: string
  operation_id?: string
  params?: Record<string, unknown> | null
  body?: Record<string, unknown> | null
  expected_status?: number
  assertions?: AssertionItem[] | null
  case_type?: CaseTypeValue
  steps?: CaseStep[] | null
}

/**
 * 质量扣分项（对齐 app/services/case_quality.py 的 QualityFlag）。
 * why：信任度是可追问的——每条扣分记录原因与分值，否则它只是个数字。
 */
export interface QualityFlag {
  reason: string
  penalty: number
}

export interface TestCase {
  id: number
  name: string
  method: string
  path: string
  operation_id: string
  params: Record<string, unknown> | null
  body: Record<string, unknown> | null
  expected_status: number
  assertions: unknown[] | null
  steps?: CaseStep[] | null
  status: CaseStatus
  source: CaseSource
  /** 前置条件类型：positive=带有效 token，其余三种验「该被拒/验签失败/资源不存在」 */
  case_type: CaseTypeValue
  /**
   * 鉴权头占位符（后端只放行「一个键 + 占位符值」）。
   * why 前端只读：它是给执行层看的元数据，手填表单项等于把真实凭据写进用例的入口。
   */
  headers: Record<string, string> | null
  /** 0-100，AI 用例逐条计算（手工用例=100） */
  trust_score: number
  /** 扣分原因；手工用例为 null */
  quality_flags?: QualityFlag[] | null
  /** 批准人（draft→active 时写入；内容变更降级后清空） */
  reviewer?: string | null
  created_at: string
  updated_at: string
}

export interface ConfirmBody {
  reviewer: string
}

export interface ConfirmResult {
  case_id: number
  status: CaseStatus
}

// ---------- 任务（app/schemas/task.py） ----------

export interface TaskCreate {
  case_ids: number[]
  timeout_seconds?: number
  force?: boolean
}

export interface Task {
  id: number
  run_id: string
  case_ids: number[]
  timeout_seconds: number
  status: TaskStatus
  pid: number | null
  celery_task_id: string | null
  error_stage: string | null
  error_msg: string | null
  started_at: string | null
  finished_at: string | null
  result_summary: Record<string, unknown> | null
  report_link: string | null
  created_at: string
  updated_at: string
}

export interface HttpExchangeTrace {
  method: string
  url: string
  request_headers: Record<string, string>
  request_body: string
  status_code: number | null
  response_headers: Record<string, string>
  response_body: string
  elapsed_ms: number | null
  redirect_count?: number
  error?: string | null
  step_index?: number | null
  step_name?: string | null
  step_role?: StepRole | null
}

export interface TaskResultItem {
  case_id: number
  name: string
  status: string
  failure_msg: string | null
  duration_ms?: number | null
  trace?: HttpExchangeTrace[] | null
  warnings?: string[] | null
}

export interface TaskResults {
  task: Task
  results: TaskResultItem[]
}

// ---------- AI 生成（app/schemas/generate.py） ----------

export interface GenerateRequest {
  document: Record<string, unknown>
  operation_ids?: string[] | null
  force_full?: boolean
}

export interface GenerationTask {
  id: number
  run_id: string
  status: TaskStatus
  operation_count: number
  celery_task_id: string | null
  prompt_version: string | null
  error_stage: string | null
  error_msg: string | null
  result_summary: Record<string, unknown> | null
  started_at: string | null
  finished_at: string | null
  created_at: string
  updated_at: string
}

// ---------- 健康检查（app/api/v1/health.py） ----------

export interface HealthRead {
  status: 'ok' | 'degraded'
  db: 'up' | 'down'
  redis: 'up' | 'down'
  worker?: 'up' | 'busy' | 'down' | 'skipped' | 'unknown'
  queue_depth?: number | null
}

// ---------- 查询参数 ----------

export interface ListCasesParams {
  page?: number
  page_size?: number
  status?: CaseStatus
  method?: HttpMethod
  operation_id?: string
  keyword?: string
}

export interface ListTasksParams {
  page?: number
  page_size?: number
  status?: TaskStatus
}

/** 生成任务 result_summary 的类型化视图（LLM 结果，字段可缺省） */
export interface GenerateSummary {
  generated?: number
  draft_created?: number
  rejected?: number
  /** 语义校验拒绝明细：reason 之外还带逐条违规（rule/level/detail） */
  rejected_detail?: {
    operation_id: string
    reason: string
    violations?: { rule: string; level: string; detail: string }[]
  }[]
  skipped_by_filter?: number
  skipped_detail?: string[]
  /** 生成链路超时：任务级预算耗尽时置 true，并留进度快照 */
  timed_out?: boolean
  /**
   * 部分失败结论（后端已判好，消费方直接用）。
   * why 必须消费它：`draft_created > 0` 不等于「全部成功」——若部分接口被语义校验拒掉，
   * 只按草稿数判成就会弹绿色「生成完成」，用户以为交付完整。后端注释明确写了
   * 「消费方（前端/报表）只关心……这里一次判完，语义唯一」，前端不读就是契约漂移。
   */
  partial?: boolean
  /** 被拒接口数（仅整接口失败时累加，与 rejected_cases 区分单位） */
  failed_operations?: number
  /** 语义校验拒收的单条用例数 */
  rejected_cases?: number
  /** LLM 输出被脱敏的片段数（>0 说明用例内容被改写过，需提示用户核对） */
  redacted?: number
  prompt_version?: string
  cost_total?: number
}

// ---------- 断言条目与批量操作 ----------

export type AssertionOp =
  | 'eq'
  | 'ne'
  | 'contains'
  | 'exists'
  | 'lt'
  | 'le'
  | 'gt'
  | 'ge'
  | 'regex'
  | 'schema'

export interface AssertionItem {
  path: string
  op: AssertionOp
  value?: unknown
}

export interface BatchFailureItem {
  case_id: number
  code: string
  detail: string
}

export interface BatchCaseResult {
  succeeded_ids: number[]
  failed: BatchFailureItem[]
}

// ---------- OpenAPI 解析与版本快照（app/schemas/swagger.py） ----------

export interface ParseResult {
  version_id: number
  version: string
  hash_version: number
  operation_count: number
  operation_ids: string[]
  warnings: string[]
}

export interface ApiVersionSummary {
  id: number
  version: string
  hash_version: number
  operation_count: number
  created_at: string
}

export interface ApiOperationInfo {
  operation_id: string
  method: string
  path: string
  requires_auth: boolean | null
  required_fields: string[]
  response_status_codes: string[]
}

export interface ApiVersionDetail {
  id: number
  version: string
  hash_version: number
  operation_count: number
  created_at: string
  operations: ApiOperationInfo[]
}

// ---------- 变更影响分析（app/schemas/impact.py） ----------

export interface AffectedCase {
  case_id: number
  name: string
  method: string
  path: string
  status?: string | null
  operation_id?: string
  matched_operation_ids?: string[]
  is_multistep?: boolean
  failed_in_last_regression?: boolean
}

export interface AnalyzeRequest {
  document: Record<string, unknown>
  new_version?: string | null
  old_version?: string | null
}

export interface AnalyzeResult {
  analysis_id: number
  old_version: string | null
  new_version: string
  added_ops: string[]
  removed_ops: string[]
  changed_ops: string[]
  breaking_changed_ops: string[]
  breaking_details?: Record<string, string[]>
  affected_cases: AffectedCase[]
  affected_summary: Record<string, number>
  orphaned_case_ids: number[]
  suggested_remap: Record<string, string>
  untested_ops: string[]
  warnings: string[]
  has_fix_hint: boolean
  fix_hint_endpoint: string
}

export interface ImpactSummary {
  analysis_id: number
  old_version: string | null
  new_version: string
  added_count: number
  removed_count: number
  changed_count: number
  breaking_count: number
  affected_count: number
  orphaned_count: number
  untested_count: number
  has_fix_hint: boolean
  has_fix_patches?: boolean
  last_regression_task_id?: string | null
  last_regression_at?: string | null
  created_at: string
}

export interface ImpactDetail {
  analysis_id: number
  old_version: string | null
  new_version: string
  added_ops: string[]
  removed_ops: string[]
  changed_ops: string[]
  breaking_changed_ops: string[]
  breaking_details: Record<string, string[]>
  affected_cases: AffectedCase[]
  affected_summary: Record<string, number>
  orphaned_case_ids: number[]
  orphaned_cases: AffectedCase[]
  suggested_remap: Record<string, string>
  untested_ops: string[]
  has_fix_hint: boolean
  fix_hint_endpoint: string
  ai_fix_hint?: { breaking_changed_ops?: string[]; suggestion?: string } | null
  ai_fix_patches?: FixPatchPayload | null
  has_fix_patches?: boolean
  last_regression_at?: string | null
  last_regression_task_id?: string | null
  last_regression_task_status?: string | null
  last_regression_executed_count?: number | null
  created_at: string
}

export interface FixHintResult {
  analysis_id: number
  ai_fix_hint: { breaking_changed_ops?: string[]; suggestion?: string } | null
}

export interface RegressionResult {
  analysis_id: number
  task_id: number
  task_status: string
  executed_case_ids: number[]
  executed_count: number
  dropped_case_ids: number[]
  dropped_count: number
  dropped_reasons: Record<string, string>
  affected_summary: Record<string, number>
}

export interface OrphanRemapItem {
  case_id: number
  new_operation_id: string
  old_operation_id?: string | null
}

export interface OrphanRemapApplied {
  case_id: number
  old_operation_id: string
  new_operation_id: string
  status: string
}

export interface OrphanRemapSkipped {
  case_id: number
  reason: string
}

export interface OrphanRemapResult {
  analysis_id: number
  remapped: OrphanRemapApplied[]
  skipped: OrphanRemapSkipped[]
}

export type FixPatchValidationStatus = 'valid' | 'warning' | 'rejected'
export type FixPatchApplyMode = 'update_to_draft' | 'clone_as_draft'

export interface FixPatchApplyHistoryItem {
  applied_at: string
  applied_mode: string
  applied_case_id: number
  original_fingerprint: string
}

export interface FixPatchFields {
  method: HttpMethod
  path: string
  params: Record<string, unknown> | null
  body: Record<string, unknown> | null
  expected_status: number
  assertions: AssertionItem[] | null
  headers: Record<string, string> | null
}

export interface FixPatchItem {
  case_id: number
  case_name: string
  operation_id: string
  case_type: string
  prompt_version: string
  original_fingerprint: string
  original_snapshot: FixPatchFields | null
  patched_fields: FixPatchFields | null
  changed_fields: string[]
  reason: string | null
  validation_status: FixPatchValidationStatus
  validation_errors: string[]
  validation_warnings: string[]
  redacted_count: number
  used_regression_context: boolean
  compacted: boolean
  generated_at: string
  applied_at: string | null
  applied_mode: string | null
  applied_case_id: number | null
  apply_history: FixPatchApplyHistoryItem[]
}

export interface FixPatchPayload {
  new_version: string
  updated_at: string
  patches: FixPatchItem[]
}

export interface FixPatchSkippedItem {
  case_id: number
  reason: string
}

export interface FixPatchGenerateRequest {
  case_ids?: number[] | null
  include_regression_context?: boolean
  force_regenerate?: boolean
}

export interface FixPatchGenerateResult {
  analysis_id: number
  patches: FixPatchItem[]
  skipped: FixPatchSkippedItem[]
  timed_out: boolean
  total_tokens: number
  cost_estimate: number
  ai_fix_patches: FixPatchPayload | null
}

export interface FixPatchApplyRequest {
  case_ids: number[]
  mode: FixPatchApplyMode
}

export interface FixPatchAppliedItem {
  source_case_id: number
  target_case_id: number
  status: string
  mode: string
}

export interface FixPatchApplyResult {
  analysis_id: number
  mode: string
  applied: FixPatchAppliedItem[]
  skipped: FixPatchSkippedItem[]
}
