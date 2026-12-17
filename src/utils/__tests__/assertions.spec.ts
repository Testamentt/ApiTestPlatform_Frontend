// 本项目编码格式：UTF-8（无 BOM）。
import { describe, expect, it } from 'vitest'
import {
  editableRowToItem,
  formatRawValue,
  inferValueKind,
  itemToEditableRow,
  parseAssertionJsonText,
  parseAssertionValue,
  validateAssertionPath,
} from '@/utils/assertions'

describe('assertions 纯函数工具', () => {
  it('校验路径白名单：合法通过，空白或含注入字符拒绝', () => {
    expect(validateAssertionPath('status_code')).toBe(true)
    expect(validateAssertionPath('data.items.0.id')).toBe(true)
    expect(validateAssertionPath('')).toBe(false)
    expect(validateAssertionPath('a b')).toBe(false)
    expect(validateAssertionPath('a;b')).toBe(false)
    expect(validateAssertionPath('123bad')).toBe(false)
  })

  it('类型推断、格式化与期望值解析', () => {
    expect(inferValueKind(200)).toBe('number')
    expect(inferValueKind(true)).toBe('boolean')
    expect(inferValueKind(null)).toBe('null')
    expect(inferValueKind('ok')).toBe('string')
    expect(inferValueKind({ a: 1 })).toBe('json')

    expect(formatRawValue({ a: 1 }, 'json')).toBe('{"a":1}')
    expect(parseAssertionValue('42', 'number')).toEqual({ ok: true, value: 42 })
    expect(parseAssertionValue('abc', 'number').ok).toBe(false)
    expect(parseAssertionValue('true', 'boolean')).toEqual({ ok: true, value: true })
    expect(parseAssertionValue('yes', 'boolean').ok).toBe(false)
    expect(parseAssertionValue('{"k":1}', 'json')).toEqual({ ok: true, value: { k: 1 } })
    expect(parseAssertionValue('{bad', 'json').ok).toBe(false)
  })

  it('行结构与 JSON 文本互转校验', () => {
    const row = itemToEditableRow({ path: 'data.id', op: 'exists', value: null })
    expect(editableRowToItem(row)).toEqual({
      ok: true,
      item: { path: 'data.id', op: 'exists', value: null },
    })

    expect(parseAssertionJsonText('')).toEqual({ ok: true, items: null })
    expect(parseAssertionJsonText('{"a":1}').ok).toBe(false)
    expect(parseAssertionJsonText('[{"path":"a;b","op":"eq"}]').ok).toBe(false)
    expect(
      parseAssertionJsonText('[{"path":"status_code","op":"eq","value":200}]'),
    ).toEqual({
      ok: true,
      items: [{ path: 'status_code', op: 'eq', value: 200 }],
    })
  })

  it('校验 5 类路径 × 10 种操作符矩阵与 schema/regex 高级规则', () => {
    expect(validateAssertionPath('elapsed_ms')).toBe(true)
    expect(validateAssertionPath('header.Content-Type')).toBe(true)
    expect(validateAssertionPath('$')).toBe(true)

    expect(
      parseAssertionJsonText('[{"path":"elapsed_ms","op":"lt","value":300}]').ok,
    ).toBe(true)
    expect(
      parseAssertionJsonText('[{"path":"header.Content-Type","op":"regex","value":"^application/json"}]').ok,
    ).toBe(true)
    expect(
      parseAssertionJsonText('[{"path":"$","op":"schema","value":{"type":"object","required":["id"]}}]').ok,
    ).toBe(true)

    // 不兼容矩阵、非法正则与禁止的 $ref 均拒绝
    expect(parseAssertionJsonText('[{"path":"elapsed_ms","op":"eq","value":100}]').ok).toBe(false)
    expect(parseAssertionJsonText('[{"path":"$","op":"contains","value":"x"}]').ok).toBe(false)
    expect(parseAssertionJsonText('[{"path":"data.name","op":"regex","value":"[unclosed"}]').ok).toBe(false)
    expect(parseAssertionJsonText('[{"path":"$","op":"schema","value":{"$ref":"#/x"}}]').ok).toBe(false)
    expect(parseAssertionJsonText('[{"path":"$","op":"schema","value":{"type":"object","patternProperties":{}}}]').ok).toBe(false)
  })
})
