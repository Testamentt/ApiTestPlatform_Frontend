// 本项目编码格式：UTF-8（无 BOM）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useHealthStore } from '@/stores/health'
import type { HealthRead } from '@/types'

const getHealthMock = vi.hoisted(() => vi.fn())

vi.mock('@/api', () => ({
  getHealth: getHealthMock,
}))

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
}

describe('useHealthStore（共享健康检查与单一定时器）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    getHealthMock.mockReset()
    setDocumentHidden(false)
  })

  afterEach(() => {
    const store = useHealthStore()
    store.stopPolling()
    store.stopPolling()
    vi.useRealTimers()
  })

  it('refresh 合并并发 in-flight 请求，失败时清空 health', async () => {
    let resolveFn!: (v: HealthRead) => void
    getHealthMock.mockImplementationOnce(
      () =>
        new Promise<HealthRead>((resolve) => {
          resolveFn = resolve
        }),
    )

    const store = useHealthStore()
    const p1 = store.refresh()
    const p2 = store.refresh()
    expect(getHealthMock).toHaveBeenCalledTimes(1)

    resolveFn({ status: 'ok', db: 'up', redis: 'up', worker: 'up', queue_depth: 0 })
    await Promise.all([p1, p2])
    expect(store.health?.status).toBe('ok')

    getHealthMock.mockRejectedValueOnce(new Error('offline'))
    await store.refresh()
    expect(store.health).toBeNull()
  })

  it('startPolling/stopPolling 引用计数控制单一定时器，并在后台隐藏时跳过请求', async () => {
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up', redis: 'up', worker: 'up', queue_depth: 0 })
    const store = useHealthStore()

    store.startPolling()
    store.startPolling()
    await Promise.resolve()
    // 两个订阅者只启动一次初始刷新与一个 30s 定时器
    expect(getHealthMock).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(getHealthMock).toHaveBeenCalledTimes(2)

    // 页面不可见时不发起定时请求
    setDocumentHidden(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(getHealthMock).toHaveBeenCalledTimes(2)

    // 第一个订阅者卸载，仍保持定时；最后一个卸载才清定时器
    setDocumentHidden(false)
    store.stopPolling()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(getHealthMock).toHaveBeenCalledTimes(3)

    store.stopPolling()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getHealthMock).toHaveBeenCalledTimes(3)
  })

  it('轮询激活期间切回可见标签页时立即刷新，停止轮询后移除监听', async () => {
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up', redis: 'up', worker: 'up', queue_depth: 0 })
    const store = useHealthStore()

    store.startPolling()
    await vi.advanceTimersByTimeAsync(0)
    expect(getHealthMock).toHaveBeenCalledTimes(1)

    setDocumentHidden(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(getHealthMock).toHaveBeenCalledTimes(1)

    setDocumentHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(getHealthMock).toHaveBeenCalledTimes(2)

    store.stopPolling()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(getHealthMock).toHaveBeenCalledTimes(2)
  })

  it('不同 Pinia 实例之间隔离定时器、订阅计数与并发锁', async () => {
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up', redis: 'up' })
    const p1 = createPinia()
    const p2 = createPinia()
    const s1 = useHealthStore(p1)
    const s2 = useHealthStore(p2)

    s1.startPolling()
    await Promise.resolve()
    expect(getHealthMock).toHaveBeenCalledTimes(1)

    // 第二个实例独立启动，不受第一个实例已存在定时器影响
    s2.startPolling()
    await Promise.resolve()
    expect(getHealthMock).toHaveBeenCalledTimes(2)

    // 停止第一个实例不影响第二个实例继续轮询
    s1.stopPolling()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(getHealthMock).toHaveBeenCalledTimes(3)

    s2.stopPolling()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getHealthMock).toHaveBeenCalledTimes(3)
  })
})
