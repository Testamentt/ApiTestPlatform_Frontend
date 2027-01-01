// 本项目编码格式：UTF-8（无 BOM）。
// 多步场景前端纯函数校验与阶段编排助手（对齐 backend/app/schemas/step.py 契约）。
import type { CaseStep, StepRole } from '@/types'

const ROLE_ORDER: Record<StepRole, number> = { setup: 0, main: 1, teardown: 2 }
const VAR_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
const TPL_TOKEN_RE = /\{\{([^{}]*)\}\}/g
const RESERVED_VARS = new Set(['token', 'TOKEN', 'ctx', 'r', 'url', 'payload', 'headers', 'params', 'body'])
// 与 Python keyword.kwlist 保持同步，防止提取变量名与执行层代码生成关键字冲突
const PYTHON_KEYWORDS = new Set([
  'False',
  'None',
  'True',
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield',
])
const TEMPLATE_ASSERTION_OPS = new Set(['eq', 'ne', 'contains'])
const MAX_HEADERS_PER_STEP = 10
const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/
const EXTRACT_HEADER_RE = /^[A-Za-z0-9-]{1,128}$/
const EXTRACT_BODY_PATH_RE = /^(?:\$|(?:[A-Za-z_][A-Za-z0-9_]*|\d+)(?:\.[A-Za-z0-9_]+)*)$/
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const FORBIDDEN_STEP_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'te',
  'trailer',
  'upgrade',
  'proxy-connection',
  'proxy-authorization',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
])

export function createDefaultStep(role: StepRole = 'main'): CaseStep {
  const defaultName = role === 'setup' ? '前置准备' : role === 'teardown' ? '清理步骤' : '主请求'
  return {
    name: defaultName,
    role,
    method: role === 'teardown' ? 'DELETE' : 'GET',
    path: '/',
    operation_id: null,
    params: null,
    body: null,
    expected_status: 200,
    assertions: null,
    case_type: 'positive',
    headers: null,
    extract: null,
    continue_on_failure: false,
  }
}

export function insertIndexForRole(steps: CaseStep[], role: StepRole): number {
  const targetOrder = ROLE_ORDER[role]
  let insertAt = 0
  for (let i = 0; i < steps.length; i += 1) {
    if (ROLE_ORDER[steps[i].role] <= targetOrder) {
      insertAt = i + 1
    } else {
      break
    }
  }
  return insertAt
}

export function canMoveStep(steps: CaseStep[], index: number, delta: -1 | 1): boolean {
  const target = index + delta
  if (target < 0 || target >= steps.length) return false
  return steps[index].role === steps[target].role
}

export function availableVarsBeforeStep(steps: CaseStep[], index: number): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (let i = 0; i < Math.min(index, steps.length); i += 1) {
    for (const ext of steps[i].extract ?? []) {
      const name = (ext.name || '').trim()
      if (
        name &&
        VAR_NAME_RE.test(name) &&
        !RESERVED_VARS.has(name) &&
        !PYTHON_KEYWORDS.has(name) &&
        !seen.has(name)
      ) {
        seen.add(name)
        out.push(name)
      }
    }
  }
  return out
}

export function hasTemplateSyntax(val: unknown, depth = 0): boolean {
  if (depth > 16 || val === null || val === undefined) return false
  if (typeof val === 'string') return val.includes('{{') || val.includes('}}')
  if (Array.isArray(val)) return val.some((item) => hasTemplateSyntax(item, depth + 1))
  if (typeof val === 'object') {
    return Object.entries(val as Record<string, unknown>).some(
      ([k, v]) => hasTemplateSyntax(k, depth + 1) || hasTemplateSyntax(v, depth + 1),
    )
  }
  return false
}

function scanTemplateRefs(val: unknown, label: string): { vars: string[]; error?: string } {
  if (val === null || val === undefined) return { vars: [] }
  if (typeof val === 'string') {
    const vars: string[] = []
    for (const m of val.matchAll(TPL_TOKEN_RE)) {
      const inner = m[1] ?? ''
      if (!VAR_NAME_RE.test(inner)) {
        return { vars: [], error: `${label} 包含非法模板表达式 ${m[0]}` }
      }
      vars.push(inner)
    }
    const stripped = val.replace(TPL_TOKEN_RE, '')
    if (stripped.includes('{{') || stripped.includes('}}')) {
      return { vars: [], error: `${label} 包含未闭合模板定界符` }
    }
    return { vars }
  }
  if (Array.isArray(val)) {
    const all: string[] = []
    for (const item of val) {
      const sub = scanTemplateRefs(item, label)
      if (sub.error) return sub
      all.push(...sub.vars)
    }
    return { vars: all }
  }
  if (typeof val === 'object') {
    const all: string[] = []
    for (const v of Object.values(val as Record<string, unknown>)) {
      const sub = scanTemplateRefs(v, label)
      if (sub.error) return sub
      all.push(...sub.vars)
    }
    return { vars: all }
  }
  return { vars: [] }
}

export function validateStepsClient(steps: CaseStep[]): string | null {
  if (!steps.length || steps.length > 10) {
    return '多步场景需包含 1..10 个步骤'
  }
  const firstMain = steps.find((s) => s.role === 'main')
  if (!firstMain) {
    return '多步场景至少需要一个 main 主步骤'
  }
  let prevOrder = -1
  const defined = new Set<string>()
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i]
    const prefix = `第 ${i + 1} 步「${step.name || '未命名'}」`
    if (!step.name?.trim()) return `${prefix}名称不能为空`
    if (CONTROL_CHAR_RE.test(step.name)) return `${prefix}名称不能包含换行或控制字符`
    const rawPath = step.path || ''
    const pathTrim = rawPath.trim()
    if (!pathTrim.startsWith('/')) return `${prefix}路径必须以 / 开头`
    if (pathTrim.includes('?') || pathTrim.includes('#')) {
      return `${prefix}路径禁止包含 ? 或 #（请改用 params）`
    }
    if (
      pathTrim.includes('\\') ||
      /\s/.test(pathTrim) ||
      CONTROL_CHAR_RE.test(rawPath)
    ) {
      return `${prefix}路径不能包含反斜杠、空白或控制字符`
    }
    if (pathTrim.split('/').includes('..')) {
      return `${prefix}路径不能包含 .. 路径穿越段`
    }
    const curOrder = ROLE_ORDER[step.role]
    if (curOrder < prevOrder) {
      return `${prefix}角色顺序须遵守 setup -> main -> teardown`
    }
    prevOrder = curOrder
    if (step.continue_on_failure && step.role !== 'teardown') {
      return `${prefix}仅 teardown 步骤允许设置失败后继续`
    }

    if (step.headers !== null && step.headers !== undefined) {
      if (typeof step.headers !== 'object' || Array.isArray(step.headers)) {
        return `${prefix}headers 必须是键值对象`
      }
      const entries = Object.entries(step.headers as Record<string, unknown>)
      if (entries.length > MAX_HEADERS_PER_STEP) {
        return `${prefix}headers 数量不能超过 ${MAX_HEADERS_PER_STEP} 个`
      }
      for (const [rawK, rawV] of entries) {
        if (!HEADER_NAME_RE.test(rawK)) {
          return `${prefix}headers 键名「${rawK}」非法（仅允许 1..64 位字母、数字与连字符）`
        }
        if (FORBIDDEN_STEP_HEADERS.has(rawK.toLowerCase())) {
          return `${prefix}headers 禁止包含受限传输/代理头: ${rawK}`
        }
        if (typeof rawV !== 'string' || !rawV || rawV.length > 256) {
          return `${prefix}headers[${rawK}] 必须为 1..256 字符非空字符串`
        }
        if (CONTROL_CHAR_RE.test(rawV)) {
          return `${prefix}headers[${rawK}] 不能包含换行或控制字符`
        }
      }
    }

    const checks: [unknown, string][] = [
      [step.path, `${prefix}路径`],
      [step.params, `${prefix}params`],
      [step.body, `${prefix}body`],
      [step.headers, `${prefix}headers`],
    ]
    for (const a of step.assertions ?? []) {
      if (TEMPLATE_ASSERTION_OPS.has(a.op)) {
        checks.push([a.value, `${prefix}断言`])
      }
    }
    for (const [target, lbl] of checks) {
      const scanned = scanTemplateRefs(target, lbl)
      if (scanned.error) return scanned.error
      const missing = scanned.vars.filter((v) => !defined.has(v))
      if (missing.length > 0) {
        return `${prefix}引用了未前置定义的变量: ${missing.join(', ')}`
      }
    }

    const stepVarNames = new Set<string>()
    for (const ext of step.extract ?? []) {
      const vn = (ext.name || '').trim()
      if (!VAR_NAME_RE.test(vn) || RESERVED_VARS.has(vn) || PYTHON_KEYWORDS.has(vn)) {
        return `${prefix}提取变量名「${ext.name}」非法或属于保留字`
      }
      if (stepVarNames.has(vn)) return `${prefix}提取变量名「${vn}」重复`
      stepVarNames.add(vn)
      const extPath = typeof ext.path === 'string' ? ext.path.trim() : ''
      if (ext.source === 'status_code') {
        if (extPath) {
          return `${prefix}变量「${vn}」来源为 status_code 时提取路径必须为空`
        }
      } else if (ext.source === 'header') {
        if (!extPath || !EXTRACT_HEADER_RE.test(extPath)) {
          return `${prefix}变量「${vn}」响应头提取路径格式非法`
        }
      } else if (!extPath || extPath.length > 255 || !EXTRACT_BODY_PATH_RE.test(extPath)) {
        return `${prefix}变量「${vn}」提取路径格式非法（仅支持 $ 或点路径如 data.id / 0.id）`
      }
      if (hasTemplateSyntax(ext.default)) {
        return `${prefix}变量「${vn}」的默认值禁止包含模板`
      }
    }
    stepVarNames.forEach((v) => defined.add(v))
  }
  if (!firstMain.operation_id?.trim()) {
    return '多步场景的首个 main 主步骤必须填写 operation_id'
  }
  return null
}
