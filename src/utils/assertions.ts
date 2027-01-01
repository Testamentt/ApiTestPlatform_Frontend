// 本项目编码格式：UTF-8（无 BOM）。
// 断言编辑纯函数（对齐 backend/app/schemas/assertion.py 与 schema_validator.py 契约）。
import type { AssertionItem, AssertionOp } from '@/types'

export const ASSERTION_PATH_RE =
  /^(?:status_code|elapsed_ms|\$|header\.[A-Za-z0-9-]+|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)$/

export type AssertionPathKind = 'status_code' | 'elapsed_ms' | 'header' | 'root' | 'json'

export const ASSERTION_OPS: { label: string; value: AssertionOp }[] = [
  { label: '等于 (eq)', value: 'eq' },
  { label: '不等于 (ne)', value: 'ne' },
  { label: '包含 (contains)', value: 'contains' },
  { label: '存在/非空 (exists)', value: 'exists' },
  { label: '小于 (lt)', value: 'lt' },
  { label: '小于等于 (le)', value: 'le' },
  { label: '大于 (gt)', value: 'gt' },
  { label: '大于等于 (ge)', value: 'ge' },
  { label: '正则 (regex)', value: 'regex' },
  { label: '结构校验 (schema)', value: 'schema' },
]

export const ALLOWED_OPS_BY_PATH_KIND: Record<AssertionPathKind, readonly AssertionOp[]> = {
  status_code: ['eq', 'ne', 'lt', 'le', 'gt', 'ge', 'exists'],
  elapsed_ms: ['lt', 'le', 'gt', 'ge', 'exists'],
  header: ['eq', 'ne', 'contains', 'exists', 'regex'],
  root: ['schema', 'exists', 'eq', 'ne'],
  json: ['eq', 'ne', 'contains', 'exists', 'lt', 'le', 'gt', 'ge', 'regex', 'schema'],
}

const VALID_OPS = new Set<string>(ASSERTION_OPS.map((o) => o.value))
const ALLOWED_SCHEMA_KEYS = new Set<string>([
  'type',
  'required',
  'properties',
  'items',
  'enum',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'nullable',
  'additionalProperties',
])
const ALLOWED_SCHEMA_TYPES = new Set<string>([
  'object',
  'array',
  'string',
  'integer',
  'number',
  'boolean',
  'null',
])
const MAX_SCHEMA_DEPTH = 8
const MAX_SCHEMA_NODES = 100
const MAX_SCHEMA_BYTES = 16_384
const MAX_REGEX_LEN = 256

export type AssertionValueKind = 'string' | 'number' | 'boolean' | 'null' | 'json'

export interface EditableAssertionRow {
  path: string
  op: AssertionOp
  kind: AssertionValueKind
  rawValue: string
}

export function classifyAssertionPath(path: string): AssertionPathKind {
  const p = path.trim()
  if (p === 'status_code') return 'status_code'
  if (p === 'elapsed_ms') return 'elapsed_ms'
  if (p === '$') return 'root'
  if (p.startsWith('header.')) return 'header'
  return 'json'
}

export function allowedOpsForPath(path: string): readonly AssertionOp[] {
  return ALLOWED_OPS_BY_PATH_KIND[classifyAssertionPath(path)]
}

export function isOpAllowedForPath(path: string, op: AssertionOp): boolean {
  return allowedOpsForPath(path).includes(op)
}

export function defaultOpForPath(path: string): AssertionOp {
  const kind = classifyAssertionPath(path)
  if (kind === 'elapsed_ms') return 'lt'
  if (kind === 'root') return 'schema'
  return 'eq'
}

export function validateAssertionPath(path: string): boolean {
  const trimmed = path.trim()
  return trimmed.length > 0 && trimmed.length <= 255 && ASSERTION_PATH_RE.test(trimmed)
}

export function isAssertionOp(op: unknown): op is AssertionOp {
  return typeof op === 'string' && VALID_OPS.has(op)
}

export function inferValueKind(value: unknown): AssertionValueKind {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'string') return 'string'
  return 'json'
}

export function formatRawValue(value: unknown, kind: AssertionValueKind): string {
  if (kind === 'null') return 'null'
  if (kind === 'boolean') return value ? 'true' : 'false'
  if (kind === 'number') return String(value ?? 0)
  if (kind === 'string') return typeof value === 'string' ? value : String(value ?? '')
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

export function parseAssertionValue(
  raw: string,
  kind: AssertionValueKind,
): { ok: true; value: unknown } | { ok: false; error: string } {
  if (kind === 'null') return { ok: true, value: null }
  if (kind === 'string') return { ok: true, value: raw }
  if (kind === 'boolean') {
    const lower = raw.trim().toLowerCase()
    if (lower === 'true') return { ok: true, value: true }
    if (lower === 'false') return { ok: true, value: false }
    return { ok: false, error: '布尔值必须是 true 或 false' }
  }
  if (kind === 'number') {
    const trimmed = raw.trim()
    if (!trimmed) return { ok: false, error: '数值不能为空' }
    const num = Number(trimmed)
    if (!Number.isFinite(num)) return { ok: false, error: '期望值不是合法数字' }
    return { ok: true, value: num }
  }
  try {
    return { ok: true, value: JSON.parse(raw) }
  } catch {
    return { ok: false, error: '期望值不是合法 JSON' }
  }
}

function validateSchemaNode(
  node: unknown,
  depth: number,
  counter: { count: number },
): string | null {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    return 'schema 必须是 JSON 对象'
  }
  if (depth > MAX_SCHEMA_DEPTH) return `schema 嵌套深度超过上限 ${MAX_SCHEMA_DEPTH}`
  counter.count += 1
  if (counter.count > MAX_SCHEMA_NODES) return `schema 节点数超过上限 ${MAX_SCHEMA_NODES}`

  const rec = node as Record<string, unknown>
  for (const key of Object.keys(rec)) {
    if (!ALLOWED_SCHEMA_KEYS.has(key)) {
      if (key === '$ref') return 'schema 禁止使用 $ref 引用'
      return `schema 包含未允许的关键字: ${key}`
    }
  }
  if ('type' in rec) {
    if (typeof rec.type !== 'string' || !ALLOWED_SCHEMA_TYPES.has(rec.type)) {
      return `schema.type 非法: ${String(rec.type)}`
    }
  }
  if ('nullable' in rec && typeof rec.nullable !== 'boolean') {
    return 'schema.nullable 必须是布尔值'
  }
  if ('additionalProperties' in rec && typeof rec.additionalProperties !== 'boolean') {
    return 'schema.additionalProperties 必须是布尔值'
  }
  if ('required' in rec) {
    if (!Array.isArray(rec.required) || rec.required.some((item) => typeof item !== 'string')) {
      return 'schema.required 必须是字符串数组'
    }
  }
  if ('enum' in rec) {
    if (!Array.isArray(rec.enum) || rec.enum.length === 0) {
      return 'schema.enum 必须是非空数组'
    }
  }
  if ('minimum' in rec && (typeof rec.minimum !== 'number' || !Number.isFinite(rec.minimum))) {
    return 'schema.minimum 必须是有限数字'
  }
  if ('maximum' in rec && (typeof rec.maximum !== 'number' || !Number.isFinite(rec.maximum))) {
    return 'schema.maximum 必须是有限数字'
  }
  if (
    'minLength' in rec &&
    (typeof rec.minLength !== 'number' || !Number.isInteger(rec.minLength) || rec.minLength < 0)
  ) {
    return 'schema.minLength 必须是非负整数'
  }
  if (
    'maxLength' in rec &&
    (typeof rec.maxLength !== 'number' || !Number.isInteger(rec.maxLength) || rec.maxLength < 0)
  ) {
    return 'schema.maxLength 必须是非负整数'
  }
  if ('properties' in rec) {
    if (
      typeof rec.properties !== 'object' ||
      rec.properties === null ||
      Array.isArray(rec.properties)
    ) {
      return 'schema.properties 必须是对象'
    }
    for (const sub of Object.values(rec.properties as Record<string, unknown>)) {
      const err = validateSchemaNode(sub, depth + 1, counter)
      if (err) return err
    }
  }
  if ('items' in rec) {
    const err = validateSchemaNode(rec.items, depth + 1, counter)
    if (err) return err
  }
  return null
}

export function validateAssertionRule(
  path: string,
  op: AssertionOp,
  value: unknown,
): string | null {
  const kind = classifyAssertionPath(path)
  if (!isOpAllowedForPath(path, op)) {
    return `路径 ${path} 不支持操作符 ${op}`
  }
  if (op === 'exists') return null
  if (kind === 'status_code' && (typeof value !== 'number' || !Number.isInteger(value))) {
    return 'status_code 期望值必须是整数'
  }
  if (
    (kind === 'elapsed_ms' || op === 'lt' || op === 'le' || op === 'gt' || op === 'ge') &&
    (typeof value !== 'number' || !Number.isFinite(value))
  ) {
    return '数值比较或 elapsed_ms 的期望值必须是有限数字'
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return '断言期望值不能为 NaN 或 Infinity'
  }
  if (kind === 'header' && typeof value !== 'string') {
    return 'header.* 断言的期望值必须是字符串'
  }
  if (op === 'regex') {
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_REGEX_LEN) {
      return `regex 期望值必须是 1..${MAX_REGEX_LEN} 字符的字符串`
    }
    try {
      new RegExp(value)
    } catch {
      return 'regex 正则表达式语法非法'
    }
  }
  if (op === 'schema') {
    let rawBytes = 0
    try {
      rawBytes = new TextEncoder().encode(JSON.stringify(value)).length
    } catch {
      return 'schema 无法序列化'
    }
    if (rawBytes > MAX_SCHEMA_BYTES) return `schema 体积超过 ${MAX_SCHEMA_BYTES} 字节上限`
    return validateSchemaNode(value, 1, { count: 0 })
  }
  return null
}

export function itemToEditableRow(raw: unknown): EditableAssertionRow {
  const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const path = typeof obj.path === 'string' ? obj.path : 'status_code'
  const op: AssertionOp = isAssertionOp(obj.op) ? obj.op : defaultOpForPath(path)
  const kind = op === 'schema' ? 'json' : inferValueKind(obj.value)
  return {
    path,
    op,
    kind,
    rawValue: formatRawValue(obj.value, kind),
  }
}

export function editableRowToItem(
  row: EditableAssertionRow,
): { ok: true; item: AssertionItem } | { ok: false; error: string } {
  const path = row.path.trim()
  if (!validateAssertionPath(path)) {
    return {
      ok: false,
      error: `路径 "${row.path}" 格式非法（仅允许 status_code / elapsed_ms / $ / header.Name / 点路径）`,
    }
  }
  if (!isAssertionOp(row.op)) {
    return { ok: false, error: `不支持的操作符: ${row.op}` }
  }
  if (row.op === 'exists') {
    return { ok: true, item: { path, op: 'exists', value: null } }
  }
  const parsed = parseAssertionValue(row.rawValue, row.kind)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const ruleErr = validateAssertionRule(path, row.op, parsed.value)
  if (ruleErr) return { ok: false, error: ruleErr }
  return { ok: true, item: { path, op: row.op, value: parsed.value } }
}

export function parseAssertionJsonText(
  text: string,
): { ok: true; items: AssertionItem[] | null } | { ok: false; error: string } {
  const trimmed = text.trim()
  if (!trimmed) return { ok: true, items: null }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { ok: false, error: 'assertions 不是合法的 JSON' }
  }
  if (
    !Array.isArray(parsed) ||
    parsed.some((item) => typeof item !== 'object' || item === null || Array.isArray(item))
  ) {
    return { ok: false, error: 'assertions 必须是断言对象数组' }
  }
  const items: AssertionItem[] = []
  for (const raw of parsed) {
    const rec = raw as Record<string, unknown>
    const path = typeof rec.path === 'string' ? rec.path.trim() : ''
    if (!validateAssertionPath(path)) {
      return { ok: false, error: `断言路径非法：${String(rec.path ?? '')}` }
    }
    if (!isAssertionOp(rec.op)) {
      return { ok: false, error: `断言操作符非法：${String(rec.op ?? '')}` }
    }
    const val = rec.op === 'exists' ? null : (rec.value ?? null)
    const ruleErr = validateAssertionRule(path, rec.op, val)
    if (ruleErr) return { ok: false, error: ruleErr }
    items.push({ path, op: rec.op, value: val })
  }
  return { ok: true, items }
}
