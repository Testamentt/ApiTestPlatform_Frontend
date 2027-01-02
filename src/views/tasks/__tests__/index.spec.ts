// 本项目编码格式：UTF-8（无 BOM）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import TasksView from '@/views/tasks/index.vue'
import type { Page, Task } from '@/types'

// why：退避/暂停/止损的规则在 @/utils/polling 里单测（polling.spec.ts），
// 这里只验证「接线」——组件是否真的按决策结果暂停、退避、停止并发提示。
const mocks = vi.hoisted(() => ({
  routeQuery: {} as Record<string, string>,
  apiGet: vi.fn(),
  listTasks: vi.fn(),
  getTaskResults: vi.fn(),
  createTask: vi.fn(),
  cancelTask: vi.fn(),
  retryTask: vi.fn(),
  rerunTask: vi.fn(),
  listCases: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.routeQuery }),
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    warning: mocks.warning,
    success: mocks.success,
    info: mocks.info,
    error: mocks.error,
  },
  ElMessageBox: { confirm: mocks.confirm },
}))

vi.mock('@/api', () => ({
  apiGet: mocks.apiGet,
  http: { defaults: { baseURL: '/api/v1' } },
}))

vi.mock('@/api/tasks', () => ({
  listTasks: mocks.listTasks,
  getTaskResults: mocks.getTaskResults,
  createTask: mocks.createTask,
  cancelTask: mocks.cancelTask,
  retryTask: mocks.retryTask,
  rerunTask: mocks.rerunTask,
}))

vi.mock('@/api/cases', () => ({ listCases: mocks.listCases }))

function makeTask(status: Task['status'], id = 1): Task {
  return {
    id,
    run_id: `run-${id}`,
    case_ids: [1],
    timeout_seconds: 300,
    status,
    pid: null,
    celery_task_id: null,
    error_stage: null,
    error_msg: null,
    started_at: null,
    finished_at: null,
    result_summary: null,
    report_link: null,
    created_at: '2026-01-01T00:00:00',
    updated_at: '2026-01-01T00:00:00',
  }
}

function pageOf(items: Task[]): Page<Task> {
  return { items, total: items.length, page: 1, page_size: 20 }
}

// Element Plus 组件与指令在单测里无全局注册，直接桩掉；插槽不渲染，避免依赖真实表格实现
const STUBS = {
  'el-table': true,
  'el-table-column': true,
  'el-pagination': true,
  'el-select': true,
  'el-option': true,
  'el-button': true,
  'el-dialog': { template: '<div><slot /><slot name="footer" /></div>' },
  'el-form': true,
  'el-form-item': true,
  'el-input-number': true,
  'el-checkbox': true,
  'el-drawer': { template: '<div><slot /></div>' },
  StatusTag: true,
}

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
}

function fireVisibilityChange(): void {
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('任务列表轮询接线', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  function mountView(): ReturnType<typeof mount> {
    wrapper = mount(TasksView, {
      global: { stubs: STUBS, directives: { loading: { mounted: () => undefined } } },
    })
    return wrapper
  }

  beforeEach(() => {
    vi.useFakeTimers()
    setDocumentHidden(false)
    mocks.routeQuery = {}
    Object.values(mocks).forEach((fn) => {
      if (typeof fn === 'function' && 'mockReset' in fn) fn.mockReset()
    })
    mocks.listCases.mockResolvedValue(pageOf([]))
  })

  afterEach(() => {
    // why：监听器挂在 document 上，不卸载会串到下一个用例
    wrapper?.unmount()
    wrapper = undefined
    setDocumentHidden(false)
    vi.useRealTimers()
  })

  it('有 pending/running 时按基准间隔轮询，全部终结后停止且不再请求', async () => {
    mocks.listTasks
      .mockResolvedValueOnce(pageOf([makeTask('running')]))
      .mockResolvedValue(pageOf([makeTask('success')]))

    const view = mountView()
    await flushPromises()
    expect(mocks.listTasks).toHaveBeenCalledTimes(1)
    expect(view.find('.filters__hint').text()).toContain('有任务执行中，每 2s 自动刷新')

    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.listTasks).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.listTasks).toHaveBeenCalledTimes(2)
    expect(view.find('.filters__hint').exists()).toBe(false)
  })

  it('无 pending/running 任务时完全不轮询', async () => {
    mocks.listTasks.mockResolvedValue(pageOf([makeTask('success'), makeTask('failed', 2)]))

    const view = mountView()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(120_000)

    expect(mocks.listTasks).toHaveBeenCalledTimes(1)
    expect(view.find('.filters__hint').exists()).toBe(false)
  })

  it('连续失败按指数退避，达到阈值后停止并提示手动刷新', async () => {
    const firedAt: number[] = []
    mocks.listTasks.mockResolvedValueOnce(pageOf([makeTask('running')])).mockImplementation(() => {
      firedAt.push(Date.now())
      return Promise.reject(new Error('boom'))
    })

    const view = mountView()
    const mountedAt = Date.now()
    await flushPromises()
    expect(mocks.listTasks).toHaveBeenCalledTimes(1)

    // 足够长的推进窗口：5 次失败（阈值）+ 之后的静默期一次性跑完
    await vi.advanceTimersByTimeAsync(10 * 60_000)

    expect(firedAt).toHaveLength(5) // 阈值 5：第 5 次失败后不再发起
    expect(firedAt[0] - mountedAt).toBeGreaterThanOrEqual(2000)
    expect([
      firedAt[1] - firedAt[0],
      firedAt[2] - firedAt[1],
      firedAt[3] - firedAt[2],
      firedAt[4] - firedAt[3],
    ]).toEqual([4000, 8000, 16_000, 30_000]) // 指数退避且 30s 封顶

    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(mocks.listTasks).toHaveBeenCalledTimes(6)
    expect(mocks.warning).toHaveBeenCalledTimes(1)
    expect(view.find('.filters__hint').text()).toContain('自动刷新已停止')
  })

  it('页面不可见时暂停轮询，回到可见立即刷新一次并恢复轮询', async () => {
    mocks.listTasks.mockResolvedValue(pageOf([makeTask('pending')]))

    const view = mountView()
    await flushPromises()
    expect(mocks.listTasks).toHaveBeenCalledTimes(1)

    setDocumentHidden(true)
    fireVisibilityChange()
    await flushPromises()
    expect(view.find('.filters__hint').text()).toContain('已暂停')

    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.listTasks).toHaveBeenCalledTimes(1) // 后台期间不发请求

    setDocumentHidden(false)
    fireVisibilityChange()
    await flushPromises()
    expect(mocks.listTasks).toHaveBeenCalledTimes(2) // 回前台立即补一次

    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.listTasks).toHaveBeenCalledTimes(3) // 轮询已恢复
  })

  it('抽屉打开且任务处于活跃态时，轮询状态变化自动刷新任务结果', async () => {
    const running = makeTask('running', 9)
    const finished = makeTask('success', 9)
    mocks.listTasks.mockResolvedValueOnce(pageOf([running])).mockResolvedValue(pageOf([finished]))
    mocks.getTaskResults.mockResolvedValue({ task: running, results: [] })

    const view = mountView()
    await flushPromises()

    const vm = wrapper!.vm as unknown as { openDrawer: (t: Task) => Promise<void> }
    await vm.openDrawer(running)
    expect(mocks.getTaskResults).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(mocks.getTaskResults).toHaveBeenCalledTimes(2)
    expect(view.exists()).toBe(true)
  })

  it('路由携带 highlight 参数时展示定位任务横幅并支持快捷打开结果', async () => {
    mocks.routeQuery = { highlight: '9' }
    const task9 = makeTask('success', 9)
    mocks.listTasks.mockResolvedValue(pageOf([task9]))
    mocks.getTaskResults.mockResolvedValue({ task: task9, results: [] })

    const view = mountView()
    await flushPromises()
    expect(view.find('.filters__highlight').text()).toContain('定位任务 #9')
    await view.find('.filters__highlight el-button-stub').trigger('click')
    await flushPromises()
    expect(mocks.getTaskResults).toHaveBeenCalledWith(9)
  })

  it('渲染失败请求脱敏快照、带沙箱属性预览报告并支持 JSON/JUnit Blob 下载与资源释放', async () => {
    const failedTask = makeTask('failed', 12)
    failedTask.report_link = '/api/v1/tasks/12/report'
    failedTask.result_summary = { trace_truncated: true }
    mocks.listTasks.mockResolvedValue(pageOf([failedTask]))
    mocks.getTaskResults.mockResolvedValue({
      task: failedTask,
      results: [
        {
          case_id: 5,
          name: 'bad-case',
          status: 'fail',
          failure_msg: '断言失败',
          duration_ms: 45,
          warnings: ['清理失败但已忽略'],
          trace: [
            {
              method: 'POST',
              url: 'http://127.0.0.1/api?token=***',
              request_headers: { Authorization: '***' },
              request_body: '{"password":"***"}',
              status_code: 500,
              response_headers: { 'content-type': 'application/json' },
              response_body: '{"err":"boom"}',
              elapsed_ms: 19.5,
              step_index: 1,
              step_name: '确认订单',
              step_role: 'main',
            },
          ],
        },
      ],
    })
    mocks.apiGet
      .mockResolvedValueOnce('<html><body>report-body</body></html>')
      .mockResolvedValueOnce('{"ok":true}')
      .mockResolvedValueOnce('<testsuites/>')
      .mockRejectedValueOnce(new Error('404'))

    const origCreate = URL.createObjectURL
    const origRevoke = URL.revokeObjectURL
    const createMock = vi.fn(() => 'blob:mock-url')
    const revokeMock = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createMock })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeMock })
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      const view = mountView()
      await flushPromises()
      const vm = wrapper!.vm as unknown as {
        openDrawer: (t: Task) => Promise<void>
        toggleTrace: (cid: number) => void
        viewReport: (t: Task) => void
        downloadReport: (id: number, fmt: 'json' | 'junit') => Promise<void>
      }
      await vm.openDrawer(failedTask)
      vm.toggleTrace(5)
      await flushPromises()

      expect(view.find('.trace-panel').text()).toContain('http://127.0.0.1/api?token=***')
      expect(view.find('.trace-panel').text()).toContain('请求耗时: 19.5ms')
      expect(view.find('.trace-panel').text()).toContain('[MAIN] 步骤 #2 · 确认订单')
      expect(view.find('.trace-trunc-banner').text()).toContain('部分步骤快照因体积限制已裁剪')

      vm.viewReport(failedTask)
      await flushPromises()
      expect(mocks.apiGet).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/tasks/12/report'),
        { baseURL: '', responseType: 'text' },
      )
      const iframe = view.find('iframe')
      expect(iframe.exists()).toBe(true)
      expect(iframe.attributes('sandbox')).toBe('')
      expect(iframe.attributes('srcdoc')).toContain('report-body')

      await vm.downloadReport(12, 'json')
      expect(createMock).toHaveBeenCalledTimes(1)
      expect(clickSpy).toHaveBeenCalledTimes(1)
      expect(revokeMock).toHaveBeenCalledWith('blob:mock-url')

      // JUnit XML 导出同样成对调用 createObjectURL / revokeObjectURL
      await vm.downloadReport(12, 'junit')
      expect(createMock).toHaveBeenCalledTimes(2)
      expect(revokeMock).toHaveBeenCalledTimes(2)

      // 异常请求不崩溃
      await vm.downloadReport(12, 'junit')
    } finally {
      clickSpy.mockRestore()
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: origCreate })
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: origRevoke })
    }
  })

  it('resolveReportUrl 拦截协议相对路径、反斜杠、非 http(s) 与跨源链接', async () => {
    mocks.listTasks.mockResolvedValue(pageOf([]))
    mountView()
    await flushPromises()
    const vm = wrapper!.vm as unknown as { viewReport: (t: Task) => void }

    const maliciousLinks = [
      '//evil.example/report.html',
      '/\\evil.example/report.html',
      'https://evil.example\\@localhost/report',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https://evil.example/api/v1/tasks/1/report',
    ]
    for (const link of maliciousLinks) {
      const t = makeTask('success', 20)
      t.report_link = link
      vm.viewReport(t)
    }
    await flushPromises()
    expect(mocks.apiGet).not.toHaveBeenCalled()
    expect(mocks.error).toHaveBeenCalledTimes(maliciousLinks.length)
  })

  it('viewReport 具备序号与卸载保护：慢旧响应不覆盖新报告且卸载后不弹窗', async () => {
    mocks.listTasks.mockResolvedValue(pageOf([]))
    let resolveFirst!: (html: string) => void
    let resolveSecond!: (html: string) => void
    mocks.apiGet
      .mockImplementationOnce(() => new Promise<string>((r) => { resolveFirst = r }))
      .mockImplementationOnce(() => new Promise<string>((r) => { resolveSecond = r }))

    const view = mountView()
    await flushPromises()
    const vm = wrapper!.vm as unknown as {
      viewReport: (t: Task) => void
      reportTaskId: number | null
      reportHtml: string
      reportVisible: boolean
    }
    const t1 = { ...makeTask('success', 1), report_link: '/api/v1/tasks/1/report' }
    const t2 = { ...makeTask('success', 2), report_link: '/api/v1/tasks/2/report' }

    vm.viewReport(t1)
    vm.viewReport(t2)
    resolveSecond('<html>report-2</html>')
    await flushPromises()
    expect(vm.reportTaskId).toBe(2)
    expect(vm.reportHtml).toBe('<html>report-2</html>')

    // 较慢的旧报告后返回，不得覆盖新报告
    resolveFirst('<html>report-1</html>')
    await flushPromises()
    expect(vm.reportTaskId).toBe(2)
    expect(vm.reportHtml).toBe('<html>report-2</html>')

    // 卸载后在途请求返回，不得改写弹窗状态
    let resolveThird!: (html: string) => void
    mocks.apiGet.mockImplementationOnce(() => new Promise<string>((r) => { resolveThird = r }))
    vm.reportVisible = false
    vm.viewReport(t1)
    view.unmount()
    wrapper = undefined
    resolveThird('<html>late</html>')
    await flushPromises()
    expect(vm.reportVisible).toBe(false)
  })

  it('离页高亮活跃任务在抽屉中持续轮询至终态，加载失败时展示明确兜底文案', async () => {
    mocks.routeQuery = { highlight: '99' }
    const doneOnPage = makeTask('success', 1)
    const offPageRunning = makeTask('running', 99)
    const offPageDone = makeTask('success', 99)
    mocks.listTasks.mockResolvedValue(pageOf([doneOnPage]))
    mocks.getTaskResults
      .mockResolvedValueOnce({ task: offPageRunning, results: [] })
      .mockResolvedValueOnce({ task: offPageDone, results: [] })

    const view = mountView()
    await flushPromises()
    expect(view.find('.filters__hint').exists()).toBe(false)

    // 打开离页运行中任务抽屉，应接管轮询
    await view.find('.filters__highlight el-button-stub').trigger('click')
    await flushPromises()
    expect(mocks.getTaskResults).toHaveBeenCalledTimes(1)
    expect(view.find('.filters__hint').text()).toContain('有任务执行中')

    // 下一次轮询刷新后转为终态并停止轮询
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(mocks.getTaskResults).toHaveBeenCalledTimes(2)
    expect(view.find('.filters__hint').exists()).toBe(false)

    // 加载失败时抽屉不留白，给出明确提示
    mocks.getTaskResults.mockRejectedValueOnce(new Error('not found'))
    const vm = wrapper!.vm as unknown as {
      highlightedTaskId: number | null
      inspectHighlighted: () => void
    }
    vm.highlightedTaskId = 404
    vm.inspectHighlighted()
    await flushPromises()
    expect(view.find('.drawer-body').exists()).toBe(true)
    expect(view.find('.drawer-empty-error').text()).toContain('未能加载任务结果')
  })

  it('创建、重试、重跑任务时重置不兼容的 status 筛选条件，防止新活跃任务被隐藏', async () => {
    const failedTask = makeTask('failed', 10)
    const successTask = makeTask('success', 11)
    const createdTask = makeTask('pending', 12)
    const rerunFresh = makeTask('pending', 13)
    mocks.listTasks.mockResolvedValue(pageOf([failedTask]))
    mocks.retryTask.mockResolvedValue(makeTask('pending', 10))
    mocks.rerunTask.mockResolvedValue(rerunFresh)
    mocks.createTask.mockResolvedValue(createdTask)
    mocks.getTaskResults.mockResolvedValue({ task: createdTask, results: [] })

    mountView()
    await flushPromises()

    const vm = wrapper!.vm as unknown as {
      filter: { page: number; page_size: number; status: '' | Task['status'] }
      selectedCaseIds: number[]
      submitCreate: () => Promise<void>
      onRetry: (row: Task) => Promise<void>
      onRerun: (row: Task) => Promise<void>
    }

    vm.filter.status = 'failed'
    await vm.onRetry(failedTask)
    expect(vm.filter.status).toBe('')

    vm.filter.status = 'success'
    await vm.onRerun(successTask)
    expect(vm.filter.status).toBe('')

    vm.filter.status = 'failed'
    vm.selectedCaseIds = [1]
    await vm.submitCreate()
    expect(vm.filter.status).toBe('')
  })

  it('安全红线守卫：tasks 模板严禁 v-html，报告预览强制 sandbox="" 与 :srcdoc 绑定，且覆盖筛选分页与取消', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(path.resolve(__dirname, '../index.vue'), 'utf-8')
    expect(src).not.toMatch(/\bv-html\b/)
    expect(src).not.toMatch(/\binnerHTML\b/)
    expect(src).toContain('sandbox=""')
    expect(src).toContain(':srcdoc="reportHtml"')

    const runningTask = makeTask('running', 33)
    mocks.listTasks.mockResolvedValue(pageOf([runningTask]))
    mocks.listCases.mockResolvedValueOnce({
      items: [{ id: 1, name: 'active-case', method: 'GET', path: '/tickets', status: 'active' }],
      total: 1,
      page: 1,
      page_size: 100,
    })
    mocks.confirm.mockResolvedValueOnce('confirm')
    mocks.cancelTask.mockResolvedValueOnce(makeTask('failed', 33))

    mountView()
    await flushPromises()
    const vm = wrapper!.vm as unknown as {
      onSearch: () => void
      onPageChange: (p: number) => void
      onSizeChange: (s: number) => void
      openCreate: () => Promise<void>
      onCancel: (row: Task) => Promise<void>
      filter: { page: number; page_size: number }
      createVisible: boolean
    }
    vm.onPageChange(2)
    expect(vm.filter.page).toBe(2)
    vm.onSizeChange(50)
    expect(vm.filter.page_size).toBe(50)
    expect(vm.filter.page).toBe(1)
    vm.onSearch()
    await vm.openCreate()
    expect(vm.createVisible).toBe(true)
    await vm.onCancel(runningTask)
    expect(mocks.cancelTask).toHaveBeenCalledWith(33)
  })
})
