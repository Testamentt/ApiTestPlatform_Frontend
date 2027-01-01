// 本项目编码格式：UTF-8（无 BOM）。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import FixPatchPanel from '@/components/impact/FixPatchPanel.vue'
import type { FixPatchItem, ImpactDetail } from '@/types'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  generateFixPatches: vi.fn(),
  applyFixPatches: vi.fn(),
  confirm: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push }),
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    success: mocks.success,
    warning: mocks.warning,
    info: mocks.info,
    error: mocks.error,
  },
  ElMessageBox: { confirm: mocks.confirm },
}))

vi.mock('@/api/impact', () => ({
  generateFixPatches: mocks.generateFixPatches,
  applyFixPatches: mocks.applyFixPatches,
}))

const ButtonStub = defineComponent({
  props: { disabled: Boolean, loading: Boolean },
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () =>
      h(
        'button',
        {
          disabled: props.disabled,
          'data-loading': props.loading ? 'true' : 'false',
          onClick: () => emit('click'),
        },
        slots.default?.(),
      )
  },
})

const CheckboxStub = defineComponent({
  props: { modelValue: Boolean, disabled: Boolean },
  emits: ['update:modelValue', 'change'],
  setup(props, { slots, emit }) {
    return () =>
      h('label', [
        h('input', {
          type: 'checkbox',
          checked: props.modelValue,
          disabled: props.disabled,
          onChange: (e: Event) => {
            const val = (e.target as HTMLInputElement).checked
            emit('update:modelValue', val)
            emit('change', val)
          },
        }),
        slots.default?.(),
      ])
  },
})

const RadioGroupStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(_props, { emit }) {
    return () =>
      h('div', { class: 'radio-group' }, [
        h(
          'button',
          { 'data-mode': 'update_to_draft', onClick: () => emit('update:modelValue', 'update_to_draft') },
          '更新原用例为草稿',
        ),
        h(
          'button',
          { 'data-mode': 'clone_as_draft', onClick: () => emit('update:modelValue', 'clone_as_draft') },
          '另存为新草稿',
        ),
      ])
  },
})

function makePatch(overrides: Partial<FixPatchItem> = {}): FixPatchItem {
  return {
    case_id: 1,
    case_name: '创建订单',
    operation_id: 'createOrder',
    case_type: 'positive',
    prompt_version: 'v1',
    original_fingerprint: 'fp-1',
    original_snapshot: {
      method: 'POST',
      path: '/orders',
      params: null,
      body: { b: 2, a: 1 },
      expected_status: 200,
      assertions: null,
      headers: null,
    },
    patched_fields: {
      method: 'POST',
      path: '/v2/orders',
      params: null,
      body: { a: 1, b: 2, currency: 'CNY' },
      expected_status: 201,
      assertions: null,
      headers: null,
    },
    changed_fields: ['path', 'body', 'expected_status'],
    reason: '路径与必填字段升级',
    validation_status: 'valid',
    validation_errors: [],
    validation_warnings: [],
    redacted_count: 0,
    used_regression_context: true,
    compacted: false,
    generated_at: '2026-12-16T00:00:00',
    applied_at: null,
    applied_mode: null,
    applied_case_id: null,
    apply_history: [],
    ...overrides,
  }
}

function makeDetail(overrides: Partial<ImpactDetail> = {}): ImpactDetail {
  return {
    analysis_id: 10,
    old_version: 'v1',
    new_version: 'v2',
    added_ops: [],
    removed_ops: [],
    changed_ops: ['createOrder'],
    breaking_changed_ops: ['createOrder'],
    breaking_details: {},
    affected_cases: [
      {
        case_id: 1,
        name: '创建订单',
        method: 'POST',
        path: '/orders',
        status: 'active',
        is_multistep: false,
        failed_in_last_regression: true,
      },
      {
        case_id: 2,
        name: '多步场景',
        method: 'POST',
        path: '/orders',
        status: 'active',
        is_multistep: true,
        failed_in_last_regression: true,
      },
    ],
    affected_summary: { total: 2 },
    orphaned_case_ids: [],
    orphaned_cases: [],
    suggested_remap: {},
    untested_ops: [],
    has_fix_hint: true,
    fix_hint_endpoint: '/api/v1/impact/10/fix-patches',
    ai_fix_patches: {
      new_version: 'v2',
      updated_at: '2026-12-16T00:00:00',
      patches: [makePatch()],
    },
    has_fix_patches: true,
    created_at: '2026-12-16T00:00:00',
    ...overrides,
  }
}

function mountPanel(detail: ImpactDetail) {
  return mount(FixPatchPanel, {
    props: { detail },
    global: {
      stubs: {
        'el-button': ButtonStub,
        'el-checkbox': CheckboxStub,
        'el-radio-group': RadioGroupStub,
        'el-radio-button': true,
        'el-tag': { template: '<span class="tag"><slot /></span>' },
      },
    },
  })
}

describe('FixPatchPanel 自愈补丁面板', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((fn) => fn.mockReset())
  })

  it('禁选多步用例、支持仅选回归失败超10条截取提示与生成 timed_out 横幅', async () => {
    const manyCases = Array.from({ length: 12 }, (_, idx) => ({
      case_id: idx + 1,
      name: `失败用例${idx + 1}`,
      method: 'POST' as const,
      path: '/orders',
      status: 'active',
      is_multistep: false,
      failed_in_last_regression: true,
    }))
    manyCases.push({
      case_id: 99,
      name: '多步禁选',
      method: 'POST',
      path: '/orders',
      status: 'active',
      is_multistep: true,
      failed_in_last_regression: true,
    })
    mocks.generateFixPatches.mockResolvedValue({
      analysis_id: 10,
      patches: [makePatch()],
      skipped: [{ case_id: 10, reason: '同步生成时间预算已耗尽，已跳过' }],
      timed_out: true,
      total_tokens: 150,
      cost_estimate: 0.00015,
      ai_fix_patches: null,
    })

    const w = mountPanel(makeDetail({ affected_cases: manyCases, ai_fix_patches: null, has_fix_patches: false }))
    // 多步用例 checkbox 应置灰禁用
    const disabledChecks = w.findAll('.candidate-item input[type="checkbox"][disabled]')
    expect(disabledChecks.length).toBe(1)

    await w.findAll('button').find((b) => b.text().includes('仅选回归失败'))!.trigger('click')
    expect(mocks.info).toHaveBeenCalledWith(expect.stringContaining('前 10 条'))

    await w.findAll('button').find((b) => b.text().includes('生成 AI 自愈补丁'))!.trigger('click')
    await flushPromises()
    expect(mocks.generateFixPatches).toHaveBeenCalledWith(10, {
      case_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      include_regression_context: true,
      force_regenerate: false,
    })
    expect(w.text()).toContain('同步生成时间预算（60s）已耗尽')
    expect(w.emitted('updated')).toBeTruthy()
  })

  it('默认折叠 Diff，展开后展示排序 JSON 与脱敏提示，compacted 与 null 隐藏 Diff', async () => {
    const compactedPatch = makePatch({
      case_id: 2,
      case_name: '压缩补丁',
      compacted: true,
      patched_fields: null,
      original_snapshot: null,
      applied_at: '2026-12-16T01:00:00',
      applied_mode: 'clone_as_draft',
      applied_case_id: 50,
      apply_history: [
        { applied_at: '2026-12-16T00:10:00', applied_mode: 'update_to_draft', applied_case_id: 2, original_fingerprint: 'f' },
      ],
    })
    const rejectedNullPatch = makePatch({
      case_id: 3,
      case_name: '空快照补丁',
      patched_fields: null,
      validation_status: 'rejected',
      validation_errors: ['LLM 输出缺字段'],
    })

    const w = mountPanel(
      makeDetail({
        ai_fix_patches: {
          new_version: 'v2',
          updated_at: '2026-12-16T00:00:00',
          patches: [makePatch(), compactedPatch, rejectedNullPatch],
        },
      }),
    )
    expect(w.text()).toContain('敏感字段与内网地址以占位符脱敏展示，应用时将自动保留原用例对应值')
    expect(w.text()).toContain('仅保留最近 5 次应用记录')
    // 默认折叠
    expect(w.find('.patch-diff-body').exists()).toBe(false)

    const diffButtons = w.findAll('button').filter((b) => b.text().includes('查看 Diff'))
    for (const btn of diffButtons) {
      await btn.trigger('click')
    }
    const diffText = w.text()
    expect(diffText).toContain('"a": 1')
    expect(diffText).toContain('该补丁已瘦身压缩')
    expect(diffText).toContain('LLM 输出缺字段')
  })

  it('支持另存为新草稿应用、漂移跳过项一键重生成及跳转草稿箱审核', async () => {
    const p1 = makePatch({ case_id: 1 })
    const p2 = makePatch({ case_id: 3, case_name: '漂移用例' })
    mocks.confirm.mockResolvedValue('confirm')
    mocks.applyFixPatches.mockResolvedValue({
      analysis_id: 10,
      mode: 'clone_as_draft',
      applied: [{ source_case_id: 1, target_case_id: 88, status: 'draft', mode: 'clone_as_draft' }],
      skipped: [{ case_id: 3, reason: '原用例在补丁生成后已被修改（含敏感字段变更），请重新生成补丁后再应用' }],
    })
    mocks.generateFixPatches.mockResolvedValue({
      analysis_id: 10,
      patches: [p2],
      skipped: [],
      timed_out: false,
      total_tokens: 100,
      cost_estimate: 0.0001,
      ai_fix_patches: null,
    })

    const w = mountPanel(
      makeDetail({
        ai_fix_patches: {
          new_version: 'v2',
          updated_at: '2026-12-16T00:00:00',
          patches: [p1, p2],
        },
      }),
    )

    // 勾选两条有效补丁 + 切换模式 clone_as_draft
    const applyChecks = w.findAll('.patch-card input[type="checkbox"]')
    await applyChecks[0].setValue(true)
    await applyChecks[1].setValue(true)
    await w.find('button[data-mode="clone_as_draft"]').trigger('click')

    await w.findAll('button').find((b) => b.text().includes('应用所选补丁'))!.trigger('click')
    await flushPromises()

    expect(mocks.applyFixPatches).toHaveBeenCalledWith(10, {
      case_ids: [1, 3],
      mode: 'clone_as_draft',
    })
    expect(w.text()).toContain('#88')

    await w.findAll('button').find((b) => b.text().includes('前往草稿箱人工审核'))!.trigger('click')
    expect(mocks.push).toHaveBeenCalledWith({ path: '/cases', query: { status: 'draft' } })

    await w.findAll('button').find((b) => b.text().includes('重新生成跳过项'))!.trigger('click')
    await flushPromises()
    expect(mocks.generateFixPatches).toHaveBeenCalledWith(10, {
      case_ids: [3],
      include_regression_context: true,
      force_regenerate: true,
    })
  })

  it('应用勾选上限为 10 条，超出时禁用剩余复选框', async () => {
    const patches = Array.from({ length: 11 }, (_, idx) =>
      makePatch({ case_id: idx + 1, case_name: `用例-${idx + 1}` }),
    )
    const w = mountPanel(
      makeDetail({
        ai_fix_patches: {
          new_version: 'v2',
          updated_at: '2026-12-16T00:00:00',
          patches,
        },
      }),
    )

    const applyChecks = w.findAll('.patch-card input[type="checkbox"]')
    for (let i = 0; i < 10; i += 1) {
      await applyChecks[i].setValue(true)
    }
    await flushPromises()
    expect((applyChecks[10].element as HTMLInputElement).disabled).toBe(true)
  })

  it('切换分析记录或卸载时丢弃在途生成/应用响应，防止串台写状态与误弹提示', async () => {
    let resolveGen!: (v: unknown) => void
    mocks.generateFixPatches.mockImplementationOnce(
      () => new Promise((r) => { resolveGen = r }),
    )

    const w = mountPanel(makeDetail({ analysis_id: 10 }))
    await w.findAll('button').find((b) => b.text().includes('生成 AI 自愈补丁'))!.trigger('click')
    // 请求未完成前切换到分析 #20
    await w.setProps({ detail: makeDetail({ analysis_id: 20 }) })

    resolveGen({
      analysis_id: 10,
      patches: [makePatch()],
      skipped: [],
      timed_out: true,
      total_tokens: 10,
      cost_estimate: 0.001,
      ai_fix_patches: null,
    })
    await flushPromises()
    expect(w.text()).not.toContain('同步生成时间预算（60s）已耗尽')
    expect(mocks.warning).not.toHaveBeenCalled()
    expect(w.emitted('updated')).toBeFalsy()

    // 在途应用请求期间切换分析记录，同样丢弃旧响应
    let resolveApply!: (v: unknown) => void
    mocks.confirm.mockResolvedValue('confirm')
    mocks.applyFixPatches.mockImplementationOnce(
      () => new Promise((r) => { resolveApply = r }),
    )
    const applyCheck = w.find('.patch-card input[type="checkbox"]')
    await applyCheck.setValue(true)
    await w.findAll('button').find((b) => b.text().includes('应用所选补丁'))!.trigger('click')
    await flushPromises()
    await w.setProps({ detail: makeDetail({ analysis_id: 30 }) })

    resolveApply({
      analysis_id: 20,
      mode: 'update_to_draft',
      applied: [{ source_case_id: 1, target_case_id: 1, status: 'draft', mode: 'update_to_draft' }],
      skipped: [],
    })
    await flushPromises()
    expect(mocks.success).not.toHaveBeenCalled()
    expect(w.emitted('updated')).toBeFalsy()
  })

  it('点击「重新生成跳过项」立即清空旧应用结果并防重复提交', async () => {
    const p1 = makePatch({ case_id: 1 })
    const p2 = makePatch({ case_id: 3, case_name: '漂移用例' })
    mocks.confirm.mockResolvedValue('confirm')
    mocks.applyFixPatches.mockResolvedValue({
      analysis_id: 10,
      mode: 'update_to_draft',
      applied: [{ source_case_id: 1, target_case_id: 1, status: 'draft', mode: 'update_to_draft' }],
      skipped: [{ case_id: 3, reason: '原用例在补丁生成后已被修改' }],
    })
    let resolveRegen!: (v: unknown) => void
    mocks.generateFixPatches.mockImplementationOnce(
      () => new Promise((r) => { resolveRegen = r }),
    )

    const w = mountPanel(
      makeDetail({
        ai_fix_patches: {
          new_version: 'v2',
          updated_at: '2026-12-16T00:00:00',
          patches: [p1, p2],
        },
      }),
    )

    const checks = w.findAll('.patch-card input[type="checkbox"]')
    await checks[0].setValue(true)
    await checks[1].setValue(true)
    await w.findAll('button').find((b) => b.text().includes('应用所选补丁'))!.trigger('click')
    await flushPromises()
    expect(w.text()).toContain('本次应用跳过 1 条')

    const regenBtn = w.findAll('button').find((b) => b.text().includes('重新生成跳过项'))!
    await regenBtn.trigger('click')
    await flushPromises()
    // 发起重新生成后，旧应用结果提示条被清空，且生成中再触发不会发出重复请求
    expect(w.text()).not.toContain('本次应用跳过 1 条')
    const genBtn = w.findAll('button').find((b) => b.text().includes('生成 AI 自愈补丁'))!
    expect(genBtn.attributes('data-loading')).toBe('true')
    await genBtn.trigger('click')
    expect(mocks.generateFixPatches).toHaveBeenCalledTimes(1)

    resolveRegen({
      analysis_id: 10,
      patches: [p2],
      skipped: [],
      timed_out: false,
      total_tokens: 10,
      cost_estimate: 0.001,
      ai_fix_patches: null,
    })
    await flushPromises()
    expect(w.emitted('updated')).toHaveLength(2)
  })
})
