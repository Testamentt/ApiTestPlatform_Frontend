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
  ElMessageBox: { prompt: vi.fn(), confirm: vi.fn() },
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
})
