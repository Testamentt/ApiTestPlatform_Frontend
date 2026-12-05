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

/** 业务错误响应（后端 AppError 统一格式） */
export interface ApiErrorBody {
  code: string
  message: string
  detail?: string | null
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

export interface CaseCreate {
  name: string
  method: HttpMethod
  path: string
  operation_id: string
  params?: Record<string, unknown> | null
  body?: Record<string, unknown> | null
  expected_status?: number
  assertions?: unknown[] | null
  /** 缺省时后端按 positive 落库（与加列前的存量行为一致） */
  case_type?: CaseTypeValue
}

export interface CaseUpdate {
  name?: string | null
  method?: HttpMethod | null
  path?: string | null
  operation_id?: string | null
  params?: Record<string, unknown> | null
  body?: Record<string, unknown> | null
  expected_status?: number | null
  assertions?: unknown[] | null
  case_type?: CaseTypeValue | null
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

export interface TaskResultItem {
  case_id: number
  name: string
  status: string
  failure_msg: string | null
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
  /** 被拒接口数（与 rejected 同源的独立键，后端单列以便消费方直接读） */
  failed_operations?: number
  /** LLM 输出被脱敏的片段数（>0 说明用例内容被改写过，需提示用户核对） */
  redacted?: number
  prompt_version?: string
  cost_total?: number
}
