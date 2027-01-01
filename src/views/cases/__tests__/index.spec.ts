// 本项目编码格式：UTF-8（无 BOM）。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, type VNode, type VNodeChild } from 'vue'
import CasesView from '@/views/cases/index.vue'
import type { Page, TestCase } from '@/types'
// why：扣分原因是「分数可追问」的唯一出口——后端有专门的评分单测，前端这里必须证明
// 它真的被渲染出来了，否则 tooltip 写错、绑错字段、被 v-if 判空都无人发现。
const mocks = vi.hoisted(() => ({
  routeQuery: {} as Record<string, string>,
  push: vi.fn(),
  listCases: vi.fn(),
  confirmCase: vi.fn(),
  createCase: vi.fn(),
  updateCase: vi.fn(),
  deleteCase: vi.fn(),
  archiveCase: vi.fn(),
  batchConfirmCases: vi.fn(),
  batchArchiveCases: vi.fn(),
  batchDeleteCases: vi.fn(),
  createTask: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  prompt: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.routeQuery }),
  useRouter: () => ({ push: mocks.push }),
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    success: mocks.success,
    error: mocks.error,
    warning: mocks.warning,
    info: vi.fn(),
  },
  ElMessageBox: { prompt: mocks.prompt, confirm: mocks.confirm },
}))

vi.mock('@/api/cases', () => ({
  listCases: mocks.listCases,
  confirmCase: mocks.confirmCase,
  createCase: mocks.createCase,
  updateCase: mocks.updateCase,
  deleteCase: mocks.deleteCase,
  archiveCase: mocks.archiveCase,
  batchConfirmCases: mocks.batchConfirmCases,
  batchArchiveCases: mocks.batchArchiveCases,
  batchDeleteCases: mocks.batchDeleteCases,
}))

vi.mock('@/api/tasks', () => ({
  createTask: mocks.createTask,
}))

function makeCase(over: Partial<TestCase> = {}): TestCase {
  return {
    id: 1,
    name: '票务列表-正向',
    method: 'GET',
    path: '/tickets',
    operation_id: 'booking_tickets',
    params: null,
    body: null,
    expected_status: 200,
    assertions: [{ path: 'status_code', op: 'eq', value: 200 }],
    status: 'draft',
    source: 'ai',
    case_type: 'positive',
    headers: null,
    trust_score: 90,
    quality_flags: null,
    reviewer: null,
    created_at: '2026-01-01T00:00:00',
    updated_at: '2026-01-01T00:00:00',
    ...over,
  }
}

function pageOf(items: TestCase[]): Page<TestCase> {
  return { items, total: items.length, page: 1, page_size: 20 }
}

/**
 * 渲染真实插槽的表格桩。
 *
 * why 不能像 tasks 用例那样把 el-table 整体桩成 true：那样列插槽不会执行，
 * 单元格内容（含 tooltip）根本不进入 DOM，测不到任何东西。
 * 这里让 table 渲染每列 default 插槽，并逐列传入首行数据——只取首行足够验证渲染逻辑。
 */
const TableStub = defineComponent({
  props: { data: { type: Array, default: () => [] } },
  emits: ['selection-change'],
  setup(props, { slots }) {
    return () => {
      const row = (props.data as TestCase[])[0]
      if (!row) return h('div', { class: 'table-empty' })
      const columns = (slots.default?.() ?? []).filter((vnode) => vnode.props?.label)
      return h(
        'div',
        { class: 'table-stub' },
        columns.map((column, index) =>
          h(
            'div',
            { class: 'table-stub__col', 'data-label': column.props?.label, key: index },
            renderColumnSlot(column, row),
          ),
        ),
      )
    }
  },
})

/**
 * 取列插槽的 default 内容并调用。
 *
 * why 单独抽函数：`VNode.children` 是 `VNodeNormalizedChildren` 联合类型，
 * 直接在模板里断言会过不了 vue-tsc；这里收敛一次类型收窄，调用点保持干净。
 */
function renderColumnSlot(column: VNode, row: TestCase): VNodeChild[] {
  const children = column.children
  if (!children || typeof children !== 'object' || Array.isArray(children)) return []
  const named = children as Record<string, unknown>
  const slot = named.default
  if (typeof slot !== 'function') return []
  // why 包成数组：h() 的 children 参数不接受裸 null，空数组才是「无内容」的合法表达
  return [(slot as (arg: { row: TestCase }) => VNodeChild)({ row })]
}

/** tooltip 桩：把 content 插槽渲染进 DOM，default 插槽原样保留。 */
const TooltipStub = defineComponent({
  props: { disabled: { type: Boolean, default: false } },
  setup(_props, { slots }) {
    return () =>
      h('div', { class: 'tooltip-stub' }, [
        h('div', { class: 'tooltip-stub__trigger' }, slots.default?.()),
        h('div', { class: 'tooltip-stub__content' }, slots.content?.()),
      ])
  },
})

/**
 * 弹窗桩：只有 visible 时才渲染内容。
 *
 * why 不能桩成 true：新建/编辑表单在真实页面里也是「点了才出现」，
 * 若让弹窗常驻，打开前的默认值断言就会在表单还没重置的情况下误通过。
 */
const DialogStub = defineComponent({
  props: { modelValue: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () =>
      props.modelValue
        ? h('div', { class: 'dialog-stub' }, [slots.default?.(), slots.footer?.()])
        : h('div', { class: 'dialog-closed' })
  },
})

/**
 * 表单桩：跳过真实校验，直接放行。
 *
 * why：本文件测的是「提交了哪些字段」，必填校验另有后端 schema 与真实交互兜底；
 * 让校验桩恒通过，用例才能聚焦在 payload 上。
 */
const FormStub = defineComponent({
  setup(_props, { slots, expose }) {
    expose({ validate: () => Promise.resolve(true) })
    return () => h('div', { class: 'form-stub' }, slots.default?.())
  },
})

/** 表单项桩：把 label 落成 data-label，方便按「前置条件」这类中文标签定位表单控件。 */
const FormItemStub = defineComponent({
  props: { label: { type: String, default: '' } },
  setup(props, { slots }) {
    return () => h('div', { class: 'form-item', 'data-label': props.label }, slots.default?.())
  },
})

/** 下拉桩：用原生 select 双向绑定，让 setValue 能真实触发 v-model。 */
const SelectStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit, slots }) {
    return () =>
      h(
        'select',
        {
          value: props.modelValue,
          onChange: (event: Event) =>
            emit('update:modelValue', (event.target as HTMLSelectElement).value),
        },
        slots.default?.(),
      )
  },
})

const OptionStub = defineComponent({
  props: { label: { type: String, default: '' }, value: { type: String, default: '' } },
  setup(props) {
    return () => h('option', { value: props.value }, props.label)
  },
})

const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h('input', {
        value: props.modelValue,
        onInput: (event: Event) =>
          emit('update:modelValue', (event.target as HTMLInputElement).value),
      })
  },
})

const ButtonStub = defineComponent({
  emits: ['click'],
  setup(_props, { slots, emit }) {
    return () => h('button', { onClick: () => emit('click') }, slots.default?.())
  },
})

/** 标签桩：type/size 落到原生属性上，让「反向用例不该是成功色」这类断言可读。 */
const TagStub = defineComponent({
  props: { type: { type: String, default: '' } },
  setup(props, { slots }) {
    return () => h('span', { class: 'tag-stub', 'data-type': props.type }, slots.default?.())
  },
})

function mountView(): ReturnType<typeof mount> {
  return mount(CasesView, {
    global: {
      stubs: {
        'el-table': TableStub,
        'el-table-column': defineComponent({
          props: { label: { type: String, default: '' } },
          setup(_p, { slots }) {
            return () => h('div', slots.default?.({ row: null }))
          },
        }),
        'el-tooltip': TooltipStub,
        'el-pagination': true,
        'el-tag': TagStub,
        'el-select': SelectStub,
        'el-option': OptionStub,
        'el-button': ButtonStub,
        'el-input': InputStub,
        'el-input-number': true,
        'el-dialog': DialogStub,
        'el-form': FormStub,
        'el-form-item': FormItemStub,
        AssertionEditor: true,
        StepEditor: true,
        StatusTag: true,
      },
      directives: { loading: { mounted: () => undefined } },
    },
  })
}

describe('用例列表：信任度扣分原因', () => {
  beforeEach(() => {
    mocks.routeQuery = {}
    Object.values(mocks).forEach((fn) => {
      if (typeof fn === 'function' && 'mockReset' in fn) fn.mockReset()
    })
  })

  it('有 quality_flags 时渲染 tooltip，文案含扣分原因与分值', async () => {
    mocks.listCases.mockResolvedValue(
      pageOf([
        makeCase({
          trust_score: 70,
          quality_flags: [
            { reason: '期望状态码不在文档声明的响应码中', penalty: 20 },
            { reason: '只有状态码断言，无字段层断言', penalty: 10 },
          ],
        }),
      ]),
    )

    const view = mountView()
    await flushPromises()

    const tip = view.find('.quality-tip')
    expect(tip.exists()).toBe(true)

    // 标题给出总分：100 - 70 = 30
    expect(tip.find('.quality-tip__title').text()).toContain('共 -30 分')

    const rows = tip.findAll('.quality-tip__row')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('-20')
    expect(rows[0].text()).toContain('期望状态码不在文档声明的响应码中')
    expect(rows[1].text()).toContain('-10')
    expect(rows[1].text()).toContain('只有状态码断言，无字段层断言')

    // 分数本身仍可见，并带可交互视觉线索
    expect(view.find('.num.trust.is-scored').text()).toBe('70')
  })

  it('无 quality_flags 时只渲染纯分数，不出现 tooltip 与 is-scored 标记', async () => {
    mocks.listCases.mockResolvedValue(pageOf([makeCase({ trust_score: 100, quality_flags: null })]))

    const view = mountView()
    await flushPromises()

    expect(view.find('.quality-tip').exists()).toBe(false)
    expect(view.find('.num.trust.is-scored').exists()).toBe(false)
    expect(view.find('.table-stub').text()).toContain('100')
  })

  it('quality_flags 为空数组时与 null 同效（不渲染 tooltip）', async () => {
    mocks.listCases.mockResolvedValue(
      pageOf([makeCase({ trust_score: 100, quality_flags: [] })]),
    )

    const view = mountView()
    await flushPromises()

    // why：后端可能写入空列表，v-if 必须按 length 判而非按 null 判
    expect(view.find('.quality-tip').exists()).toBe(false)
  })
})

/** 按按钮文案找按钮：Element Plus 的按钮没有稳定的可读 id，文案是唯一稳定锚点。 */
function buttonByText(view: ReturnType<typeof mount>, text: string) {
  const button = view.findAll('button').find((node) => node.text().includes(text))
  if (!button) throw new Error(`未找到按钮：${text}`)
  return button
}

/**
 * 读下拉当前值。
 *
 * why 显式传 HTMLSelectElement 泛型：wrapper.element 的默认类型只有 Node 的成员，
 * 不标注就拿不到 value；这是 vue-test-utils 的 find 泛型入口，不是类型断言绕过。
 */
function selectedCaseType(view: ReturnType<typeof mount>): string {
  return view.find<HTMLSelectElement>('[data-label="前置条件"] select').element.value
}

describe('用例前置条件 case_type', () => {
  beforeEach(() => {
    mocks.routeQuery = {}
    Object.values(mocks).forEach((fn) => {
      if (typeof fn === 'function' && 'mockReset' in fn) fn.mockReset()
    })
    mocks.listCases.mockResolvedValue(pageOf([makeCase()]))
    mocks.createCase.mockResolvedValue(makeCase())
    mocks.updateCase.mockResolvedValue(makeCase())
  })

  it('列表把 case_type 渲染成中文标签，反向用例不与正向同色', async () => {
    mocks.listCases.mockResolvedValue(
      pageOf([
        makeCase({
          case_type: 'missing_resource',
          name: '票务详情-资源不存在',
          path: '/tickets/999999',
        }),
      ]),
    )

    const view = mountView()
    await flushPromises()

    const cell = view.find('.table-stub [data-label="类型"]')
    expect(cell.exists()).toBe(true)
    expect(cell.text()).toBe('资源不存在')

    // why：反向用例若标成成功色，审核人会当成正常用例放过——颜色本身是语义的一部分
    expect(cell.find('.tag-stub').attributes('data-type')).not.toBe('success')
  })

  it('后端新增未知 case_type 时原样回显，不渲染成空白', async () => {
    // why：枚举由后端定义，前端是后升级的一侧——回显原文才能让「契约漂移」被看见，
    // 直接丢弃会让整列空白，看起来像数据丢了
    mocks.listCases.mockResolvedValue(
      pageOf([makeCase({ case_type: 'rate_limited' as TestCase['case_type'] })]),
    )

    const view = mountView()
    await flushPromises()

    expect(view.find('.table-stub [data-label="类型"]').text()).toBe('rate_limited')
  })

  it('新建用例不选前置条件时，提交值为 positive', async () => {
    const view = mountView()
    await flushPromises()

    await buttonByText(view, '新建用例').trigger('click')
    await flushPromises()

    // 弹窗默认值本身也要是 positive，而不是只在提交时兜底
    expect(selectedCaseType(view)).toBe('positive')

    await buttonByText(view, '保存').trigger('click')
    await flushPromises()

    expect(mocks.createCase).toHaveBeenCalledTimes(1)
    expect(mocks.createCase.mock.calls[0][0]).toMatchObject({ case_type: 'positive' })
  })

  it('新建用例切换下拉后，提交值随之为所选类型', async () => {
    const view = mountView()
    await flushPromises()

    await buttonByText(view, '新建用例').trigger('click')
    await flushPromises()

    await view.find('[data-label="前置条件"] select').setValue('invalid_token')
    await buttonByText(view, '保存').trigger('click')
    await flushPromises()

    expect(mocks.createCase.mock.calls[0][0]).toMatchObject({ case_type: 'invalid_token' })
  })

  it('编辑时回填原有 case_type，切换后按新值提交', async () => {
    mocks.listCases.mockResolvedValue(pageOf([makeCase({ case_type: 'anonymous' })]))

    const view = mountView()
    await flushPromises()

    await buttonByText(view, '编辑').trigger('click')
    await flushPromises()
    // why：编辑不回填会让「只想改个路径」的保存把已有前置条件悄悄改回 positive
    expect(selectedCaseType(view)).toBe('anonymous')

    await view.find('[data-label="前置条件"] select').setValue('missing_resource')
    await buttonByText(view, '保存').trigger('click')
    await flushPromises()

    expect(mocks.updateCase.mock.calls[0][1]).toMatchObject({ case_type: 'missing_resource' })
  })

  it('headers 只读展示：可见占位符原文，但提交 payload 不带 headers', async () => {
    mocks.listCases.mockResolvedValue(
      pageOf([makeCase({ case_type: 'invalid_token', headers: { Authorization: '<INVALID_TOKEN>' } })]),
    )

    const view = mountView()
    await flushPromises()

    await buttonByText(view, '编辑').trigger('click')
    await flushPromises()

    const headersItem = view.find('[data-label="鉴权头"]')
    expect(headersItem.exists()).toBe(true)
    expect(headersItem.text()).toContain('Authorization: <INVALID_TOKEN>')
    // why：给输入框就会有人把真实密钥填进去（后端白名单只为「占位符」开口）
    expect(headersItem.find('input').exists()).toBe(false)

    await buttonByText(view, '保存').trigger('click')
    await flushPromises()

    // why：不传 headers 才是「不改」，否则只读展示会变成一次覆盖写
    expect(mocks.updateCase.mock.calls[0][1]).not.toHaveProperty('headers')
  })

  it('active 用例编辑保存后若后端未降级，不得误报降级警告', async () => {
    mocks.listCases.mockResolvedValue(pageOf([makeCase({ status: 'active' })]))
    mocks.updateCase.mockResolvedValue(makeCase({ status: 'active' }))

    const view = mountView()
    await flushPromises()

    await buttonByText(view, '编辑').trigger('click')
    await flushPromises()
    await buttonByText(view, '保存').trigger('click')
    await flushPromises()

    expect(mocks.warning).not.toHaveBeenCalled()
    expect(mocks.success).toHaveBeenCalledWith('用例已更新')
  })
})

describe('用例管理：路由过滤、单条归档与批量治理', () => {
  beforeEach(() => {
    mocks.routeQuery = {}
    Object.values(mocks).forEach((fn) => {
      if (typeof fn === 'function' && 'mockReset' in fn) fn.mockReset()
    })
    mocks.confirm.mockResolvedValue('confirm')
    mocks.prompt.mockResolvedValue({ value: 'alice' })
  })

  it('挂载时读取 route.query.operation_id 发起初始过滤，且支持单条归档', async () => {
    mocks.routeQuery = { operation_id: 'listTickets', status: 'draft' }
    mocks.listCases.mockResolvedValue(pageOf([makeCase({ id: 3, status: 'draft' })]))
    mocks.archiveCase.mockResolvedValue({ case_id: 3, status: 'archived' })

    const view = mountView()
    await flushPromises()
    expect(mocks.listCases).toHaveBeenCalledWith(
      expect.objectContaining({ operation_id: 'listTickets', status: 'draft' }),
    )

    await buttonByText(view, '归档').trigger('click')
    await flushPromises()
    expect(mocks.archiveCase).toHaveBeenCalledWith(3)
  })

  it('批量激活部分失败时弹出明细；选中 active 用例可直接发起执行任务并跳转', async () => {
    const c1 = makeCase({ id: 1, status: 'draft' })
    const c2 = makeCase({ id: 2, status: 'active' })
    mocks.listCases.mockResolvedValue(pageOf([c1, c2]))
    mocks.batchConfirmCases.mockResolvedValue({
      succeeded_ids: [1],
      failed: [{ case_id: 2, code: 'INVALID_CONFIRM', detail: '已激活或受限' }],
    })
    mocks.batchArchiveCases.mockResolvedValue({ succeeded_ids: [1, 2], failed: [] })
    mocks.batchDeleteCases.mockResolvedValue({ succeeded_ids: [1], failed: [] })
    mocks.createTask.mockResolvedValue({ id: 99, status: 'pending' })

    const view = mountView()
    await flushPromises()

    view.findComponent(TableStub).vm.$emit('selection-change', [c1, c2])
    await flushPromises()
    expect(view.find('.batch-bar').text()).toContain('已选 2 条用例')

    await buttonByText(view, '批量激活').trigger('click')
    await flushPromises()
    expect(mocks.batchConfirmCases).toHaveBeenCalledWith([1, 2], 'alice')
    expect(mocks.warning).toHaveBeenCalled()

    await buttonByText(view, '批量归档').trigger('click')
    await flushPromises()
    expect(mocks.batchArchiveCases).toHaveBeenCalledWith([1, 2])

    await buttonByText(view, '批量删除').trigger('click')
    await flushPromises()
    expect(mocks.batchDeleteCases).toHaveBeenCalledWith([1, 2])

    await buttonByText(view, '发起执行任务').trigger('click')
    await flushPromises()
    expect(mocks.createTask).toHaveBeenCalledWith({ case_ids: [2] })
    expect(mocks.push).toHaveBeenCalledWith({ path: '/tasks', query: { highlight: '99' } })
  })

  it('列表展示多步徽标；切回单步前二次确认并拦截残留 {{var}} 模板', async () => {
    const multiCase = makeCase({
      id: 7,
      name: '多步场景用例',
      steps: [
        {
          name: '主步',
          role: 'main',
          method: 'POST',
          path: '/orders/{{oid}}',
          operation_id: 'createOrder',
          expected_status: 201,
          case_type: 'positive',
        },
      ],
    })
    mocks.listCases.mockResolvedValue(pageOf([multiCase]))
    const view = mountView()
    await flushPromises()

    expect(view.text()).toContain('多步 · 1步')
    await buttonByText(view, '编辑').trigger('click')
    await flushPromises()

    await buttonByText(view, '单步用例').trigger('click')
    await flushPromises()
    expect(mocks.confirm).toHaveBeenCalled()

    await buttonByText(view, '保存').trigger('click')
    await flushPromises()
    expect(mocks.error).toHaveBeenCalledWith('切回单步前请先清理路径、参数、请求体或断言中的 {{var}} 模板')
  })

  it('当前页为空但 total > 0 时自动回退到最大有效页并仅重拉一次', async () => {
    mocks.listCases
      .mockResolvedValueOnce(pageOf([makeCase({ id: 1 })]))
      .mockResolvedValueOnce({ items: [], total: 40, page: 3, page_size: 20 })
      .mockResolvedValueOnce({ items: [makeCase({ id: 21, name: '第二页用例' })], total: 40, page: 2, page_size: 20 })

    const view = mountView()
    await flushPromises()
    const vm = wrapperVm(view)
    vm.onPageChange(3)
    await flushPromises()

    expect(vm.filter.page).toBe(2)
    expect(mocks.listCases).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: 20 }))
    expect(view.text()).toContain('第二页用例')

    // 若回退后依然返回空列表，最多只重拉一次不死循环
    mocks.listCases
      .mockResolvedValueOnce({ items: [], total: 40, page: 4, page_size: 20 })
      .mockResolvedValueOnce({ items: [], total: 40, page: 2, page_size: 20 })
    const callsBefore = mocks.listCases.mock.calls.length
    vm.onPageChange(4)
    await flushPromises()
    expect(vm.filter.page).toBe(2)
    expect(mocks.listCases).toHaveBeenCalledTimes(callsBefore + 2)
  })
})

function wrapperVm(view: ReturnType<typeof mount>): {
  filter: { page: number; page_size: number }
  onPageChange: (page: number) => void
} {
  return view.vm as unknown as {
    filter: { page: number; page_size: number }
    onPageChange: (page: number) => void
  }
}
