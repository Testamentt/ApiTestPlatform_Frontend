// 本项目编码格式：UTF-8（无 BOM）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import GenerateView from '@/views/generate/index.vue'
import type { GenerateSummary, GenerationTask } from '@/types'

// why 这个页面此前零测试，而它承载的判定直接决定用户对"生成是否完整"的判断：
// 只按 draft_created > 0 判成功，会把「部分接口被拒」「超时中断」渲染成绿色完成。
// 这里锁住三档提示与去抖/轮询接线，避免以后又退化成「看数量」。

const mocks = vi.hoisted(() => ({
  routeQuery: {} as Record<string, string>,
  createGeneration: vi.fn(),
  getGeneration: vi.fn(),
  listCases: vi.fn(),
  confirmCase: vi.fn(),
  updateCase: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  prompt: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.routeQuery }),
}))

vi.mock('@/api/generate', () => ({
  createGeneration: mocks.createGeneration,
  getGeneration: mocks.getGeneration,
}))
vi.mock('@/api/cases', () => ({
  listCases: mocks.listCases,
  confirmCase: mocks.confirmCase,
  updateCase: mocks.updateCase,
}))
vi.mock('element-plus', () => ({
  ElMessage: {
    success: mocks.success,
    warning: mocks.warning,
    error: mocks.error,
    info: vi.fn(),
  },
  ElMessageBox: { prompt: mocks.prompt, confirm: vi.fn() },
}))

function makeTask(
  status: GenerationTask['status'],
  summary: GenerateSummary | null,
): GenerationTask {
  return { id: 1, status, result_summary: summary } as unknown as GenerationTask
}

let pinia: ReturnType<typeof createPinia>

function mountView() {
  pinia = createPinia()
  setActivePinia(pinia)
  return mount(GenerateView, {
    global: {
      plugins: [pinia],
      stubs: {
        RouterLink: true,
        'el-table': { template: '<div><slot /></div>' },
        'el-table-column': { template: '<div />' },
        'el-upload': { template: '<div><slot /></div>' },
      },
    },
  })
}

/** 驱动一次轮询并在任务进入终态后返回。 */
async function runPolling(wrapper: ReturnType<typeof mount>, task: GenerationTask) {
  mocks.getGeneration.mockResolvedValue(task)
  const vm = wrapper.vm as unknown as {
    genTask: GenerationTask | null
    startPolling: (id: number) => void
  }
  vm.genTask = makeTask('running', null)
  vm.startPolling(1)
  vi.advanceTimersByTime(2000)
  await flushPromises()
}

describe('generate 终态判定', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.listCases.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 10 })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it('全部成功：绿色成功提示', async () => {
    const wrapper = mountView()
    await runPolling(
      wrapper,
      makeTask('success', { draft_created: 5, rejected: 0, partial: false }),
    )
    expect(mocks.success).toHaveBeenCalled()
    expect(mocks.warning).not.toHaveBeenCalled()
  })

  it('部分接口被拒（partial=true）：必须是 warning 而不是绿色成功', async () => {
    const wrapper = mountView()
    await runPolling(
      wrapper,
      makeTask('success', {
        draft_created: 5, // 注意：草稿数 > 0，只看数量会误判成功
        rejected: 3,
        failed_operations: 3,
        partial: true,
      }),
    )
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.warning).toHaveBeenCalled()
    expect(String(mocks.warning.mock.calls[0][0])).toContain('部分完成')
  })

  it('超时中断（timed_out=true）：必须提示未跑到的接口需重新生成', async () => {
    const wrapper = mountView()
    await runPolling(
      wrapper,
      makeTask('success', { draft_created: 2, timed_out: true }),
    )
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.warning).toHaveBeenCalled()
    expect(String(mocks.warning.mock.calls[0][0])).toContain('超时')
  })

  it('0 草稿：warning 并指向跳过/被拒明细', async () => {
    const wrapper = mountView()
    await runPolling(wrapper, makeTask('success', { draft_created: 0, rejected: 0 }))
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.warning).toHaveBeenCalled()
    expect(String(mocks.warning.mock.calls[0][0])).toContain('未产生任何草稿')
  })

  it('有脱敏时成功提示附带核对提醒', async () => {
    const wrapper = mountView()
    await runPolling(
      wrapper,
      makeTask('success', { draft_created: 3, redacted: 2, partial: false }),
    )
    expect(mocks.success).toHaveBeenCalled()
    expect(String(mocks.success.mock.calls[0][0])).toContain('脱敏')
  })

  it('使用不重叠 setTimeout 轮询且支持同一 operation_id 多条被拒明细渲染', async () => {
    let resolvePoll!: (v: GenerationTask) => void
    mocks.getGeneration.mockImplementationOnce(
      () =>
        new Promise<GenerationTask>((resolve) => {
          resolvePoll = resolve
        }),
    )
    const wrapper = mountView()
    const vm = wrapper.vm as unknown as {
      genTask: GenerationTask | null
      startPolling: (id: number) => void
    }
    vm.genTask = makeTask('running', null)
    vm.startPolling(1)

    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.getGeneration).toHaveBeenCalledTimes(1)
    // 慢请求未返回前，再推进 4s 也不得发出重叠轮询
    await vi.advanceTimersByTimeAsync(4000)
    expect(mocks.getGeneration).toHaveBeenCalledTimes(1)

    resolvePoll(
      makeTask('success', {
        draft_created: 0,
        rejected: 2,
        rejected_cases: 2,
        failed_operations: 0,
        partial: true,
        rejected_detail: [
          { operation_id: 'dupOp', reason: '语义校验未通过: err1' },
          { operation_id: 'dupOp', reason: '语义校验未通过: err2' },
        ],
      }),
    )
    await flushPromises()
    expect(wrapper.findAll('.gen-rejected__item')).toHaveLength(2)
  })

  it('路由携带 operation_ids 时自动预填定向接口输入框', async () => {
    mocks.routeQuery = { operation_ids: 'opA,opB' }
    const wrapper = mountView()
    await flushPromises()
    const vm = wrapper.vm as unknown as { operationIdsText: string }
    expect(vm.operationIdsText).toBe('opA,opB')
    mocks.routeQuery = {}
  })

  it('failed 且 timed_out=true 时仍提示超时中断并刷新已产出草稿', async () => {
    const wrapper = mountView()
    await runPolling(
      wrapper,
      makeTask('failed', { draft_created: 2, timed_out: true }),
    )
    expect(mocks.warning).toHaveBeenCalled()
    expect(String(mocks.warning.mock.calls[0][0])).toContain('超时中断')
    expect(mocks.listCases).toHaveBeenCalledTimes(2)
  })

  it('组件在 submitGenerate / pollOnce / onConfirmDraft 在途时卸载，不启动孤儿轮询也不弹提示', async () => {
    let resolveCreate!: (task: GenerationTask) => void
    mocks.createGeneration.mockImplementationOnce(
      () => new Promise<GenerationTask>((r) => { resolveCreate = r }),
    )
    const wrapper = mountView()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      docText: string
      submitGenerate: () => Promise<void>
      onConfirmDraft: (row: { id: number }) => Promise<void>
    }
    vm.docText = '{"openapi":"3.0.3","paths":{"/ping":{"get":{}}}}'
    const pendingSubmit = vm.submitGenerate()
    wrapper.unmount()
    resolveCreate(makeTask('running', null))
    await pendingSubmit
    await vi.advanceTimersByTimeAsync(60_000)

    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.getGeneration).not.toHaveBeenCalled()

    // 卸载 mid-pollOnce：终态响应回来后不得弹 toast 或刷新草稿
    let resolvePoll!: (task: GenerationTask) => void
    mocks.getGeneration.mockImplementationOnce(
      () => new Promise<GenerationTask>((r) => { resolvePoll = r }),
    )
    const w2 = mountView()
    await flushPromises()
    const initialListCalls = mocks.listCases.mock.calls.length
    const vm2 = w2.vm as unknown as {
      genTask: GenerationTask | null
      startPolling: (id: number) => void
    }
    vm2.genTask = makeTask('running', null)
    vm2.startPolling(1)
    await vi.advanceTimersByTimeAsync(2000)
    w2.unmount()
    resolvePoll(makeTask('success', { draft_created: 3, partial: false }))
    await flushPromises()
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.listCases).toHaveBeenCalledTimes(initialListCalls)

    // 卸载 mid-onConfirmDraft：确认激活不继续弹 toast
    let resolveConfirm!: () => void
    mocks.prompt.mockResolvedValueOnce({ value: 'alice' })
    mocks.confirmCase.mockImplementationOnce(() => new Promise<void>((r) => { resolveConfirm = r }))
    const w3 = mountView()
    await flushPromises()
    const vm3 = w3.vm as unknown as { onConfirmDraft: (row: { id: number }) => Promise<void> }
    const pendingConfirm = vm3.onConfirmDraft({ id: 9 })
    await flushPromises()
    w3.unmount()
    resolveConfirm()
    await pendingConfirm
    expect(mocks.success).not.toHaveBeenCalled()
  })

  it('连续失败或超时停表后展示停止提示且隐藏脉冲点，点「刷新进度」立即发起 pollOnce', async () => {
    mocks.getGeneration.mockRejectedValue(new Error('network'))
    const wrapper = mountView()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      genTask: GenerationTask | null
      startPolling: (id: number) => void
      resumePolling: () => void
    }
    vm.genTask = makeTask('running', null)
    vm.startPolling(1)
    await flushPromises()
    expect(wrapper.find('.gen-progress__pulse').exists()).toBe(true)

    // 推进至连续 5 次失败触发停表
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    await flushPromises()
    expect(mocks.error).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.gen-progress__pulse').exists()).toBe(false)
    expect(wrapper.find('.gen-progress__wait').text()).toContain('自动刷新已停止')
    expect(wrapper.find('.gen-progress__wait').text()).not.toContain('LLM 生成中')

    // 点「刷新进度」应立即调用 getGeneration，无需干等 2s
    const callsBefore = mocks.getGeneration.mock.calls.length
    mocks.getGeneration.mockResolvedValueOnce(makeTask('running', null))
    vm.resumePolling()
    await flushPromises()
    expect(mocks.getGeneration).toHaveBeenCalledTimes(callsBefore + 1)
    expect(wrapper.find('.gen-progress__pulse').exists()).toBe(true)

    // 超过 30 分钟会话超时停表同样隐藏脉冲并展示超时提示
    mocks.getGeneration.mockResolvedValue(makeTask('running', null))
    await vi.advanceTimersByTimeAsync(31 * 60_000)
    await flushPromises()
    expect(wrapper.find('.gen-progress__pulse').exists()).toBe(false)
    expect(wrapper.find('.gen-progress__wait').text()).toContain('轮询超时')
    wrapper.unmount()
  })

  it('文档预检覆盖空内容、超 2MB、非法格式、非对象、缺 paths 及合法 YAML 提交流程', async () => {
    mocks.createGeneration.mockResolvedValue(makeTask('pending', null))
    const wrapper = mountView()
    await flushPromises()
    const vm = wrapper.vm as unknown as {
      docText: string
      operationIdsText: string
      handleFileChange: (f: { raw?: File }) => void
      submitGenerate: () => Promise<void>
    }

    // 1. 文件上传超 2MB 拦截
    vm.handleFileChange({ raw: { size: 2_000_001 } as File })
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('2MB'))
    mocks.error.mockClear()

    // 2. 空文档 warning
    vm.docText = '   '
    await vm.submitGenerate()
    expect(mocks.warning).toHaveBeenCalledWith(expect.stringContaining('粘贴或上传'))
    mocks.warning.mockClear()

    // 3. 非法 JSON/YAML 报错
    vm.docText = ':::not-valid: ['
    await vm.submitGenerate()
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('合法 JSON'))
    mocks.error.mockClear()

    // 4. 非对象（数组）报错
    vm.docText = '[1, 2, 3]'
    await vm.submitGenerate()
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('对象结构'))
    mocks.error.mockClear()

    // 5. 缺少 paths 字段报错
    vm.docText = '{"openapi":"3.0.3"}'
    await vm.submitGenerate()
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('paths'))
    mocks.error.mockClear()

    // 6. 合法 YAML + 定向 operation_ids 正常提交
    vm.docText = 'openapi: 3.0.3\npaths:\n  /ping:\n    get:\n      operationId: ping\n'
    vm.operationIdsText = 'ping, listOrders, createOrder'
    await vm.submitGenerate()
    expect(mocks.createGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        operation_ids: ['ping', 'listOrders', 'createOrder'],
      }),
    )
    wrapper.unmount()
  })
})
