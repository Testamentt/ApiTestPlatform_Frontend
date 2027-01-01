// 本项目编码格式：UTF-8（无 BOM）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import DashboardView from '@/views/dashboard/index.vue'

// why 这个页面此前零测试：它是产品首页，统计口径错（如用 page_size=100 拉全量被截断）
// 会让「任务总数/成功数」长期显示错值而没人发现。这里只验接线与口径，不验样式。

const mocks = vi.hoisted(() => ({
  getHealth: vi.fn(),
  listCases: vi.fn(),
  listTasks: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
}))

vi.mock('@/api', () => ({ getHealth: mocks.getHealth }))
vi.mock('@/api/cases', () => ({ listCases: mocks.listCases }))
vi.mock('@/api/tasks', () => ({ listTasks: mocks.listTasks }))
vi.mock('element-plus', () => ({
  ElMessage: { warning: mocks.warning, success: mocks.success, error: vi.fn(), info: vi.fn() },
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: vi.fn() }),
}))

const page = <T,>(items: T[], total: number) => ({ items, total, page: 1, page_size: 1 })

// why 共用同一个 pinia 实例：组件通过 global.plugins 注入 pinia，
// 若测试侧另建一个 setActivePinia()，两边的 store 不是同一个对象——
// 组件里 setToken 改了它自己的 store，测试读到的仍是空值（实测踩过）。
let pinia: ReturnType<typeof createPinia>

function mountView() {
  pinia = createPinia()
  setActivePinia(pinia)
  return mount(DashboardView, {
    global: {
      plugins: [pinia],
      // why stub el-table / el-table-column：jsdom 下 Element Plus 的表格会走
      // scoped slot 渲染真实行，缺数据时解构 row 会抛 Unhandled Rejection，
      // 与本测试目标（统计口径与令牌联动）无关，替换成占位组件即可。
      stubs: {
        StatusTag: true,
        RouterLink: true,
        'el-table': { template: '<div><slot /></div>' },
        'el-table-column': { template: '<div />' },
      },
    },
  })
}

describe('dashboard 统计口径', () => {
  beforeEach(() => {
    mocks.getHealth.mockResolvedValue({ status: 'ok', db: 'ok', redis: 'ok' })
    // 关键：每个口径都走 page_size=1 + total，而不是拉全量后数 length
    mocks.listCases.mockImplementation((params: { status?: string }) =>
      Promise.resolve(page([], params.status === 'draft' ? 7 : 3)),
    )
    mocks.listTasks.mockImplementation((params: { status?: string; page_size?: number }) => {
      if (!params.status) return Promise.resolve(page([], 0))
      const totals: Record<string, number> = {
        pending: 2,
        running: 1,
        success: 10,
        failed: 4,
      }
      return Promise.resolve(page([], totals[params.status] ?? 0))
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('无 token 时不请求统计（避免未鉴权的 401 噪音）', async () => {
    mountView()
    await flushPromises()
    expect(mocks.listCases).not.toHaveBeenCalled()
    expect(mocks.listTasks).not.toHaveBeenCalled()
  })

  it('任务总数按四态 total 相加，而不是取某一页长度', async () => {
    const { useUserStore } = await import('@/stores/user')
    const store = useUserStore()
    store.setToken('t')
    const wrapper = mountView()
    await flushPromises()
    // 2 + 1 + 10 + 4 = 17：若实现退化成「拉全量数 length」，这里会是 0 或某单态值
    expect(wrapper.text()).toContain('17')
  })

  it('健康检查失败时降级为空而不抛错', async () => {
    mocks.getHealth.mockRejectedValue(new Error('down'))
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.exists()).toBe(true)
  })

  it('空令牌提交给出警告且不写入 store', async () => {
    const { useUserStore } = await import('@/stores/user')
    const store = useUserStore()
    const wrapper = mountView()
    await flushPromises()
    const vm = wrapper.vm as unknown as { tokenInput: string; submitToken: () => void }
    vm.tokenInput = '   '
    vm.submitToken()
    expect(mocks.warning).toHaveBeenCalledWith('令牌不能为空')
    expect(store.token).toBe('')
  })

  it('有效令牌提交后写入 store', async () => {
    const wrapper = mountView() // 必须先挂载：它才建立 activePinia
    await flushPromises()
    const { useUserStore } = await import('@/stores/user')
    const store = useUserStore()
    const vm = wrapper.vm as unknown as { tokenInput: string; submitToken: () => void }
    vm.tokenInput = '  my-token  '
    vm.submitToken()
    expect(store.token).toBe('my-token') // trim 后写入
    expect(mocks.success).toHaveBeenCalled()
  })

  it('健康胶囊与 Worker 行正确反映 status=degraded 与 worker/queue_depth', async () => {
    mocks.getHealth.mockResolvedValue({
      status: 'degraded',
      db: 'up',
      redis: 'up',
      worker: 'down',
      queue_depth: 4,
    })
    const { useUserStore } = await import('@/stores/user')
    const wrapper = mountView()
    useUserStore().setToken('t')
    await flushPromises()

    const pill = wrapper.find('.health-pill')
    expect(pill.classes()).toContain('is-down')
    expect(pill.classes()).not.toContain('degraded')
    expect(wrapper.text()).toContain('Worker')
    expect(wrapper.text()).toContain('down')
    expect(wrapper.text()).toContain('积压 4')
  })

  it('含空格、换行或非 ASCII 字符的令牌被拦截，不写入 store', async () => {
    const wrapper = mountView()
    await flushPromises()
    const { useUserStore } = await import('@/stores/user')
    const store = useUserStore()
    const vm = wrapper.vm as unknown as { tokenInput: string; submitToken: () => void }

    for (const badToken of ['bad token', 'line1\nline2', '中文token']) {
      vm.tokenInput = badToken
      vm.submitToken()
      expect(store.token).toBe('')
    }
    expect(mocks.warning).toHaveBeenCalledTimes(3)
  })

  it('loadStats 具备序号与清令牌竞态保护：旧慢请求与登出后返回不污染统计', async () => {
    let resolveSlowDraft!: (v: ReturnType<typeof page>) => void
    let callIdx = 0
    mocks.listCases.mockImplementation((params: { status?: string }) => {
      callIdx += 1
      if (callIdx === 1 && params.status === 'draft') {
        return new Promise((r) => { resolveSlowDraft = r })
      }
      return Promise.resolve(page([], params.status === 'draft' ? 99 : 5))
    })

    const wrapper = mountView()
    const { useUserStore } = await import('@/stores/user')
    const store = useUserStore()
    store.setToken('tok-1')
    await flushPromises()

    const vm = wrapper.vm as unknown as { loadStats: () => Promise<void>; draftCount: number }
    // 第二次快速刷新先返回 99
    await vm.loadStats()
    expect(vm.draftCount).toBe(99)

    // 第一次慢请求后返回 7，不得把 99 覆盖回旧值
    resolveSlowDraft(page([], 7))
    await flushPromises()
    expect(vm.draftCount).toBe(99)

    // 清空令牌期间的在途请求不得回写统计
    let resolveLogoutDraft!: (v: ReturnType<typeof page>) => void
    mocks.listCases.mockImplementationOnce(() => new Promise((r) => { resolveLogoutDraft = r }))
    const pending = vm.loadStats()
    store.clearToken()
    resolveLogoutDraft(page([], 88))
    await pending
    await flushPromises()
    expect(vm.draftCount).toBe(0)
  })
})
