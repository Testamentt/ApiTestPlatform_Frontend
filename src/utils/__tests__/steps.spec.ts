// 本项目编码格式：UTF-8（无 BOM）。
import { describe, expect, it } from 'vitest'
import {
  availableVarsBeforeStep,
  canMoveStep,
  createDefaultStep,
  hasTemplateSyntax,
  insertIndexForRole,
  validateStepsClient,
} from '@/utils/steps'
import type { CaseStep } from '@/types'

describe('steps 纯函数编排与前端静态校验', () => {
  it('按角色区间智能计算插入位置并限制跨阶段移动', () => {
    const steps: CaseStep[] = [
      createDefaultStep('setup'),
      createDefaultStep('main'),
      createDefaultStep('teardown'),
    ]
    expect(insertIndexForRole([createDefaultStep('main')], 'setup')).toBe(0)
    expect(insertIndexForRole(steps, 'setup')).toBe(1)
    expect(insertIndexForRole(steps, 'main')).toBe(2)
    expect(insertIndexForRole(steps, 'teardown')).toBe(3)

    expect(canMoveStep(steps, 0, 1)).toBe(false)
    expect(canMoveStep(steps, 1, -1)).toBe(false)
    const twoMains = [createDefaultStep('main'), createDefaultStep('main')]
    expect(canMoveStep(twoMains, 0, 1)).toBe(true)
    expect(canMoveStep(twoMains, 1, -1)).toBe(true)
  })

  it('精确计算前置可用变量并拦截未定义/非法模板/乱序', () => {
    const s0 = createDefaultStep('setup')
    s0.name = '登录准备'
    s0.extract = [{ name: 'order_id', source: 'body', path: 'data.id', required: true }]
    const s1 = createDefaultStep('main')
    s1.name = '查订单'
    s1.path = '/orders/{{order_id}}'
    s1.assertions = [{ path: 'data.id', op: 'eq', value: '{{order_id}}' }]
    expect(availableVarsBeforeStep([s0, s1], 0)).toEqual([])
    expect(availableVarsBeforeStep([s0, s1], 1)).toEqual(['order_id'])
    expect(validateStepsClient([s0, s1])).toBeNull()

    const badRef = createDefaultStep('main')
    badRef.path = '/orders/{{missing_id}}'
    expect(validateStepsClient([s0, badRef])).toContain('未前置定义')

    const badTpl = createDefaultStep('main')
    badTpl.body = { a: '{{a.b}}' }
    expect(validateStepsClient([badTpl])).toContain('非法模板')

    const badPath = createDefaultStep('main')
    badPath.path = '/orders?id=1'
    expect(validateStepsClient([badPath])).toContain('禁止包含 ? 或 #')

    expect(hasTemplateSyntax({ nested: [{ a: '{{x}}' }] })).toBe(true)
    expect(hasTemplateSyntax({ nested: [{ a: 'plain' }] })).toBe(false)
  })
})
