// 本项目编码格式：UTF-8（无 BOM）。
// 多步场景前端纯函数校验与阶段编排助手（对齐 backend/app/schemas/step.py 契约）。
import type { CaseStep, StepRole } from '@/types'

const ROLE_ORDER: Record<StepRole, number> = { setup: 0, main: 1, teardown: 2 }
const VAR_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
const TPL_TOKEN_RE = /\{\{([^{}]*)\}\}/g
const RESERVED_VARS = new Set(['token', 'TOKEN', 'ctx', 'r', 'url', 'payload', 'headers', 'params', 'body'])
const TEMPLATE_ASSERTION_OPS = new Set(['eq', 'ne', 'contains'])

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
      if (name && VAR_NAME_RE.test(name) && !seen.has(name)) {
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
  if (!steps.some((s) => s.role === 'main')) {
    return '多步场景至少需要一个 main 主步骤'
  }
  let prevOrder = -1
  const defined = new Set<string>()
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i]
    const prefix = `第 ${i + 1} 步「${step.name || '未命名'}」`
    if (!step.name?.trim()) return `${prefix}名称不能为空`
    if (/[\r\n]/.test(step.name)) return `${prefix}名称不能包含换行符`
    const pathTrim = (step.path || '').trim()
    if (!pathTrim.startsWith('/')) return `${prefix}路径必须以 / 开头`
    if (pathTrim.includes('?') || pathTrim.includes('#')) {
      return `${prefix}路径禁止包含 ? 或 #（请改用 params）`
    }
    const curOrder = ROLE_ORDER[step.role]
    if (curOrder < prevOrder) {
      return `${prefix}角色顺序须遵守 setup -> main -> teardown`
    }
    prevOrder = curOrder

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
      if (!VAR_NAME_RE.test(vn) || RESERVED_VARS.has(vn)) {
        return `${prefix}提取变量名「${ext.name}」非法或属于保留字`
      }
      if (stepVarNames.has(vn)) return `${prefix}提取变量名「${vn}」重复`
      stepVarNames.add(vn)
      if (ext.source !== 'status_code' && !(ext.path || '').trim()) {
        return `${prefix}变量「${vn}」需填写提取路径`
      }
      if (hasTemplateSyntax(ext.default)) {
        return `${prefix}变量「${vn}」的默认值禁止包含模板`
      }
    }
    stepVarNames.forEach((v) => defined.add(v))
  }
  return null
}
