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
    s1.operation_id = 'get_order'
    s1.path = '/orders/{{order_id}}'
    s1.assertions = [{ path: 'data.id', op: 'eq', value: '{{order_id}}' }]
    expect(availableVarsBeforeStep([s0, s1], 0)).toEqual([])
    expect(availableVarsBeforeStep([s0, s1], 1)).toEqual(['order_id'])
    expect(validateStepsClient([s0, s1])).toBeNull()

    const badRef = createDefaultStep('main')
    badRef.operation_id = 'get_order'
    badRef.path = '/orders/{{missing_id}}'
    expect(validateStepsClient([s0, badRef])).toContain('未前置定义')

    const badTpl = createDefaultStep('main')
    badTpl.operation_id = 'get_order'
    badTpl.body = { a: '{{a.b}}' }
    expect(validateStepsClient([badTpl])).toContain('非法模板')

    const badPath = createDefaultStep('main')
    badPath.operation_id = 'get_order'
    badPath.path = '/orders?id=1'
    expect(validateStepsClient([badPath])).toContain('禁止包含 ? 或 #')

    expect(hasTemplateSyntax({ nested: [{ a: '{{x}}' }] })).toBe(true)
    expect(hasTemplateSyntax({ nested: [{ a: 'plain' }] })).toBe(false)
  })

  it('拦截路径穿越/空白/反斜杠、Python 保留字、非法提取路径、受限请求头与首个 main 缺少 operation_id', () => {
    const makeValidMain = (): CaseStep => ({
      ...createDefaultStep('main'),
      operation_id: 'create_order',
      path: '/orders',
    })

    // 路径安全校验：.. / 空白 / 反斜杠
    expect(validateStepsClient([{ ...makeValidMain(), path: '/orders/../secret' }])).toContain('..')
    expect(validateStepsClient([{ ...makeValidMain(), path: '/orders/ 1' }])).toContain('反斜杠、空白或控制字符')
    expect(validateStepsClient([{ ...makeValidMain(), path: '/orders\\admin' }])).toContain('反斜杠、空白或控制字符')

    // 提取变量名拦截 Python 保留关键字
    expect(
      validateStepsClient([
        { ...makeValidMain(), extract: [{ name: 'class', source: 'body', path: 'data.id' }] },
      ]),
    ).toContain('保留字')
    expect(
      validateStepsClient([
        { ...makeValidMain(), extract: [{ name: 'return', source: 'body', path: 'data.id' }] },
      ]),
    ).toContain('保留字')

    // 提取路径语法校验（body / header / status_code）
    expect(
      validateStepsClient([
        { ...makeValidMain(), extract: [{ name: 'oid', source: 'body', path: 'data;id' }] },
      ]),
    ).toContain('提取路径格式非法')
    expect(
      validateStepsClient([
        { ...makeValidMain(), extract: [{ name: 'req_id', source: 'header', path: 'Bad Header' }] },
      ]),
    ).toContain('响应头提取路径格式非法')
    expect(
      validateStepsClient([
        { ...makeValidMain(), extract: [{ name: 'code', source: 'status_code', path: 'data.code' }] },
      ]),
    ).toContain('必须为空')
    expect(
      validateStepsClient([
        { ...makeValidMain(), extract: [{ name: 'code', source: 'status_code', path: null }] },
      ]),
    ).toBeNull()

    // headers 校验：非字符串值、禁止传输头、超 10 个头
    expect(
      validateStepsClient([
        { ...makeValidMain(), headers: { 'X-Count': 123 as unknown as string } },
      ]),
    ).toContain('非空字符串')
    expect(
      validateStepsClient([{ ...makeValidMain(), headers: { Host: 'evil.example' } }]),
    ).toContain('受限传输/代理头')
    expect(
      validateStepsClient([{ ...makeValidMain(), headers: { 'Content-Length': '99' } }]),
    ).toContain('受限传输/代理头')
    const elevenHeaders: Record<string, string> = {}
    for (let i = 1; i <= 11; i += 1) elevenHeaders[`X-H-${i}`] = `v${i}`
    expect(validateStepsClient([{ ...makeValidMain(), headers: elevenHeaders }])).toContain('不能超过 10 个')

    // 首个 main 步骤必须填写 operation_id；setup/teardown/后续 main 可省略
    expect(validateStepsClient([createDefaultStep('main')])).toContain('首个 main 主步骤必须填写 operation_id')
    const setup = createDefaultStep('setup')
    const main1 = makeValidMain()
    const main2 = createDefaultStep('main')
    const teardown = createDefaultStep('teardown')
    expect(validateStepsClient([setup, main1, main2, teardown])).toBeNull()
  })
})
