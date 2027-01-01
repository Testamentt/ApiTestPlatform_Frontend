// 本项目编码格式：UTF-8（无 BOM）。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, type VNode, type VNodeChild } from 'vue'
import ImpactView from '@/views/impact/index.vue'
import type {
  AnalyzeResult,
  ApiVersionDetail,
  ApiVersionSummary,
  ImpactDetail,
  ImpactSummary,
  Page,
} from '@/types'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  analyzeImpact: vi.fn(),
  listImpacts: vi.fn(),
  getImpactDetail: vi.fn(),
  triggerRegression: vi.fn(),
  generateFixHints: vi.fn(),
  remapOrphans: vi.fn(),
  listApiVersions: vi.fn(),
  getApiVersionDetail: vi.fn(),
  archiveCase: vi.fn(),
  confirm: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.push }),
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    success: mocks.success,
    warning: mocks.warning,
    error: mocks.error,
    info: vi.fn(),
  },
  ElMessageBox: { confirm: mocks.confirm },
}))

vi.mock('@/api/cases', () => ({
  archiveCase: mocks.archiveCase,
}))

vi.mock('@/api/impact', () => ({
  analyzeImpact: mocks.analyzeImpact,
  listImpacts: mocks.listImpacts,
  getImpactDetail: mocks.getImpactDetail,
  triggerRegression: mocks.triggerRegression,
  generateFixHints: mocks.generateFixHints,
  remapOrphans: mocks.remapOrphans,
  generateFixPatches: vi.fn(),
  applyFixPatches: vi.fn(),
}))

vi.mock('@/api/parse', () => ({
  listApiVersions: mocks.listApiVersions,
  getApiVersionDetail: mocks.getApiVersionDetail,
  parseSwagger: vi.fn(),
}))

const ButtonStub = defineComponent({
  props: { disabled: Boolean },
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () =>
      h('button', { disabled: props.disabled, onClick: () => emit('click') }, slots.default?.())
  },
})

const TableStub = defineComponent({
  props: { data: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    return () => {
      const rows = props.data as Record<string, unknown>[]
      if (!rows.length) return h('div', { class: 'table-empty' })
      const cols = (slots.default?.() ?? []).filter((v) => v.props?.label)
      return h(
        'div',
        { class: 'table-stub' },
        rows.map((row, rIdx) =>
          h(
            'div',
            { class: 'table-stub__row', key: rIdx },
            cols.map((col: VNode, cIdx: number) => {
              const children = col.children as Record<string, unknown> | null
              const slot = children && typeof children.default === 'function' ? children.default : null
              const content: VNodeChild = slot
                ? (slot as (arg: { row: Record<string, unknown> }) => VNodeChild)({ row })
                : String(row[col.props?.prop] ?? '')
              return h('div', { 'data-label': col.props?.label, key: cIdx }, [content])
            }),
          ),
        ),
      )
    }
  },
})

const InputStub = defineComponent({
  props: {
    modelValue: { type: String, default: '' },
    type: { type: String, default: 'text' },
    disabled: Boolean,
    placeholder: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h(props.type === 'textarea' ? 'textarea' : 'input', {
        value: props.modelValue,
        disabled: props.disabled,
        placeholder: props.placeholder,
        onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value),
      })
  },
})

const StatusTagStub = defineComponent({
  props: { status: { type: String, default: '' } },
  setup(props) {
    return () => h('span', { class: 'status-tag-stub', 'data-status': props.status }, props.status)
  },
})

const page = <T,>(items: T[]): Page<T> => ({ items, total: items.length, page: 1, page_size: 20 })

function mountView() {
  return mount(ImpactView, {
    global: {
      stubs: {
        'el-button': ButtonStub,
        'el-table': TableStub,
        'el-table-column': true,
        'el-input': InputStub,
        'el-select': { template: '<select><slot /></select>' },
        'el-option': true,
        'el-upload': { template: '<div><slot /></div>' },
        'el-tag': { template: '<span class="tag"><slot /></span>' },
        'el-pagination': true,
        StatusTag: StatusTagStub,
        FixPatchPanel: true,
      },
      directives: { loading: { mounted: () => undefined } },
    },
  })
}

describe('变更影响分析与版本库视图', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((fn) => fn.mockReset())
    mocks.listApiVersions.mockResolvedValue(
      page<ApiVersionSummary>([
        { id: 1, version: 'v1', hash_version: 3, operation_count: 1, created_at: '2026-12-15T00:00:00' },
      ]),
    )
    mocks.listImpacts.mockResolvedValue(
      page<ImpactSummary>([
        {
          analysis_id: 10,
          old_version: 'v1',
          new_version: 'v2',
          added_count: 0,
          removed_count: 1,
          changed_count: 1,
          breaking_count: 1,
          affected_count: 1,
          orphaned_count: 1,
          untested_count: 1,
          has_fix_hint: true,
          created_at: '2026-12-15T00:00:00',
        },
      ]),
    )
  })

  it('挂载拉取版本与历史；点击查看详情后可一键回归、生成建议并迁移孤儿', async () => {
    const detail: ImpactDetail = {
      analysis_id: 10,
      old_version: 'v1',
      new_version: 'v2',
      added_ops: ['getUsers'],
      removed_ops: ['listUsers'],
      changed_ops: ['createUser'],
      breaking_changed_ops: ['createUser'],
      breaking_details: { createUser: ['新增必填项：body:email'] },
      affected_cases: [{ case_id: 5, name: '创建用户', method: 'POST', path: '/users', status: 'active' }],
      affected_summary: { total: 1 },
      orphaned_case_ids: [8],
      orphaned_cases: [
        { case_id: 8, name: '旧用户列表', method: 'GET', path: '/users', operation_id: 'listUsers' },
      ],
      suggested_remap: { listUsers: 'getUsers' },
      untested_ops: ['getUsers'],
      has_fix_hint: true,
      fix_hint_endpoint: '/api/v1/impact/10/fix-hints',
      ai_fix_hint: null,
      created_at: '2026-12-15T00:00:00',
    }
    mocks.getImpactDetail.mockResolvedValue(detail)
    mocks.triggerRegression.mockResolvedValue({
      analysis_id: 10,
      task_id: 77,
      task_status: 'pending',
      executed_case_ids: [5],
      executed_count: 1,
      dropped_case_ids: [],
      dropped_count: 0,
      dropped_reasons: {},
      affected_summary: { total: 1, executed: 1, dropped: 0 },
    })
    mocks.generateFixHints.mockResolvedValue({
      analysis_id: 10,
      ai_fix_hint: { suggestion: '补充必填字段 email' },
    })
    mocks.remapOrphans.mockResolvedValue({
      analysis_id: 10,
      remapped: [{ case_id: 8, old_operation_id: 'listUsers', new_operation_id: 'getUsers', status: 'draft' }],
      skipped: [],
    })
    mocks.confirm.mockResolvedValue('confirm')
    mocks.archiveCase.mockResolvedValue({ case_id: 8, status: 'archived' })

    const view = mountView()
    await flushPromises()
    expect(mocks.listApiVersions).toHaveBeenCalledTimes(1)
    expect(mocks.listImpacts).toHaveBeenCalledTimes(1)

    const viewBtn = view.findAll('button').find((b) => b.text().trim() === '查看')
    await viewBtn!.trigger('click')
    await flushPromises()

    expect(view.text()).toContain('新增必填项：body:email')

    // 一键回归与跳转任务
    await view.findAll('button').find((b) => b.text().includes('一键回归'))!.trigger('click')
    await flushPromises()
    expect(mocks.triggerRegression).toHaveBeenCalledWith(10)
    await view.findAll('button').find((b) => b.text().includes('查看回归任务'))!.trigger('click')
    expect(mocks.push).toHaveBeenCalledWith({ path: '/tasks', query: { highlight: '77' } })

    // AI 修复建议
    await view.findAll('button').find((b) => b.text().includes('生成 AI 修复建议'))!.trigger('click')
    await flushPromises()
    expect(view.text()).toContain('补充必填字段 email')

    // 确认孤儿迁移
    await view.findAll('button').find((b) => b.text().includes('确认迁移'))!.trigger('click')
    await flushPromises()
    expect(mocks.remapOrphans).toHaveBeenCalledWith(10, [
      { case_id: 8, new_operation_id: 'getUsers' },
    ])

    // 未覆盖接口跳转 AI 生成
    await view.findAll('button').find((b) => b.text().includes('去 AI 生成补充用例'))!.trigger('click')
    expect(mocks.push).toHaveBeenCalledWith({
      path: '/generate',
      query: { operation_ids: 'getUsers' },
    })
  })

  it('发起新版文档分析与版本库接口清单跳转用例', async () => {
    const analyzeRes: AnalyzeResult = {
      analysis_id: 11,
      old_version: 'v1',
      new_version: 'v2',
      added_ops: ['newOp'],
      removed_ops: [],
      changed_ops: [],
      breaking_changed_ops: [],
      breaking_details: {},
      affected_cases: [],
      affected_summary: { total: 0 },
      orphaned_case_ids: [],
      suggested_remap: {},
      untested_ops: ['newOp'],
      warnings: [],
      has_fix_hint: false,
      fix_hint_endpoint: '',
    }
    mocks.analyzeImpact.mockResolvedValue(analyzeRes)
    const verDetail: ApiVersionDetail = {
      id: 1,
      version: 'v1',
      hash_version: 3,
      operation_count: 1,
      created_at: '2026-12-15T00:00:00',
      operations: [
        {
          operation_id: 'listUsers',
          method: 'GET',
          path: '/users',
          requires_auth: false,
          required_fields: [],
          response_status_codes: ['200'],
        },
      ],
    }
    mocks.getApiVersionDetail.mockResolvedValue(verDetail)

    const view = mountView()
    await flushPromises()

    await view.find('textarea').setValue('{"openapi":"3.0.3","paths":{"/u":{"get":{}}}}')
    await view.findAll('button').find((b) => b.text().includes('开始分析'))!.trigger('click')
    await flushPromises()
    expect(mocks.analyzeImpact).toHaveBeenCalledTimes(1)

    // 切到 OpenAPI 版本库 Tab 并查看接口清单
    await view.findAll('button').find((b) => b.text().includes('OpenAPI 版本库'))!.trigger('click')
    await flushPromises()
    await view.findAll('button').find((b) => b.text().includes('查看接口'))!.trigger('click')
    await flushPromises()
    expect(view.text()).toContain('listUsers')

    await view.findAll('button').find((b) => b.text().includes('关联用例'))!.trigger('click')
    expect(mocks.push).toHaveBeenCalledWith({
      path: '/cases',
      query: { operation_id: 'listUsers' },
    })
  })

  it('多步多孤儿按 (case_id, old_operation_id) 展开改绑并支持一键归档', async () => {
    const multiDetail: ImpactDetail = {
      analysis_id: 12,
      old_version: 'v1',
      new_version: 'v2',
      added_ops: ['setupV2', 'cleanV2'],
      removed_ops: ['oldSetup', 'oldClean'],
      changed_ops: [],
      breaking_changed_ops: [],
      breaking_details: {},
      affected_cases: [],
      affected_summary: { total: 0 },
      orphaned_case_ids: [21],
      orphaned_cases: [
        {
          case_id: 21,
          name: '多步场景',
          method: 'POST',
          path: '/orders',
          operation_id: 'runMain',
          matched_operation_ids: ['oldSetup', 'oldClean'],
        },
      ],
      suggested_remap: { oldSetup: 'setupV2', oldClean: 'cleanV2' },
      untested_ops: [],
      has_fix_hint: false,
      fix_hint_endpoint: '',
      created_at: '2026-12-15T00:00:00',
    }
    mocks.getImpactDetail.mockResolvedValue(multiDetail)
    mocks.remapOrphans.mockResolvedValue({ analysis_id: 12, remapped: [], skipped: [] })
    mocks.confirm.mockResolvedValue('confirm')
    mocks.archiveCase.mockResolvedValue({ case_id: 21, status: 'archived' })

    const view = mountView()
    await flushPromises()
    await view.findAll('button').find((b) => b.text().trim() === '查看')!.trigger('click')
    await flushPromises()

    await view.findAll('button').find((b) => b.text().includes('确认迁移'))!.trigger('click')
    await flushPromises()
    expect(mocks.remapOrphans).toHaveBeenCalledWith(12, [
      { case_id: 21, old_operation_id: 'oldSetup', new_operation_id: 'setupV2' },
      { case_id: 21, old_operation_id: 'oldClean', new_operation_id: 'cleanV2' },
    ])

    await view.findAll('button').find((b) => b.text().trim() === '归档')!.trigger('click')
    await flushPromises()
    expect(mocks.archiveCase).toHaveBeenCalledWith(21)
  })

  it('已迁移或已归档孤儿展示现态且禁用编辑与提交，并在表下展示跳过原因', async () => {
    const mixedDetail: ImpactDetail = {
      analysis_id: 15,
      old_version: 'v1',
      new_version: 'v2',
      added_ops: ['newUsersV2', 'newActive'],
      removed_ops: ['oldUsers', 'oldArchived', 'oldActive'],
      changed_ops: [],
      breaking_changed_ops: [],
      breaking_details: {},
      affected_cases: [],
      affected_summary: { total: 0 },
      orphaned_case_ids: [31, 32, 33],
      orphaned_cases: [
        {
          case_id: 31,
          name: '已迁移用例',
          method: 'GET',
          path: '/users',
          status: 'draft',
          operation_id: 'newUsersV2',
          matched_operation_ids: [],
        },
        {
          case_id: 32,
          name: '已归档用例',
          method: 'GET',
          path: '/old',
          status: 'archived',
          operation_id: 'oldArchived',
          matched_operation_ids: ['oldArchived'],
        },
        {
          case_id: 33,
          name: '待迁移用例',
          method: 'GET',
          path: '/active',
          status: 'active',
          operation_id: 'oldActive',
          matched_operation_ids: ['oldActive'],
        },
      ],
      suggested_remap: {
        newUsersV2: 'shouldNotFill',
        oldArchived: 'shouldNotFillArchived',
        oldActive: 'newActive',
      },
      untested_ops: [],
      has_fix_hint: false,
      fix_hint_endpoint: '',
      created_at: '2026-12-15T00:00:00',
    }
    mocks.getImpactDetail.mockResolvedValue(mixedDetail)
    mocks.remapOrphans.mockResolvedValue({
      analysis_id: 15,
      remapped: [],
      skipped: [{ case_id: 33, reason: '目标 operation_id 不存在于新版本' }],
    })

    const view = mountView()
    await flushPromises()
    await view.findAll('button').find((b) => b.text().trim() === '查看')!.trigger('click')
    await flushPromises()

    // 找到孤儿迁移表格（包含"原 operation_id"列）
    const orphanRows = view
      .findAll('.table-stub__row')
      .filter((r) => r.find('[data-label="原 operation_id"]').exists())
    expect(orphanRows).toHaveLength(3)

    // 行 1（已迁移）：现态 StatusTag=draft，"原 operation_id"不展示新 operation_id，输入与归档均禁用
    expect(orphanRows[0].find('.status-tag-stub').attributes('data-status')).toBe('draft')
    expect(orphanRows[0].find('[data-label="原 operation_id"]').text()).not.toContain('newUsersV2')
    expect(orphanRows[0].find('input').attributes('disabled')).toBeDefined()
    expect(orphanRows[0].find('button').attributes('disabled')).toBeDefined()

    // 行 2（已归档）：现态 StatusTag=archived，输入与归档均禁用
    expect(orphanRows[1].find('.status-tag-stub').attributes('data-status')).toBe('archived')
    expect(orphanRows[1].find('input').attributes('disabled')).toBeDefined()
    expect(orphanRows[1].find('button').attributes('disabled')).toBeDefined()

    // 行 3（待迁移）：仅提交未处置行，并在表格下方渲染跳过明细
    await view.findAll('button').find((b) => b.text().includes('确认迁移'))!.trigger('click')
    await flushPromises()
    expect(mocks.remapOrphans).toHaveBeenCalledWith(15, [
      { case_id: 33, new_operation_id: 'newActive' },
    ])
    expect(view.find('.orphan-skipped').text()).toContain('#33（目标 operation_id 不存在于新版本）')
  })
})
