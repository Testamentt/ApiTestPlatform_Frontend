// 本项目编码格式：UTF-8（无 BOM）。
// 共享后端健康状态 Store：AppLayout 与 Dashboard 共用一份状态与单一定时器，消除重复轮询。
import { defineStore } from 'pinia'
import { getHealth } from '@/api'
import type { HealthRead } from '@/types'

interface HealthRuntime {
  timer: number | undefined
  inFlight: Promise<void> | null
  subscribers: number
  onVisibilityChange: (() => void) | null
}

// why：以 store 实例为键隔离定时器、并发锁与订阅计数，防止跨 Pinia 实例或测试重挂载泄露状态
const runtimeMap = new WeakMap<object, HealthRuntime>()

function getRuntime(store: object): HealthRuntime {
  let rt = runtimeMap.get(store)
  if (!rt) {
    rt = {
      timer: undefined,
      inFlight: null,
      subscribers: 0,
      onVisibilityChange: null,
    }
    runtimeMap.set(store, rt)
  }
  return rt
}

export const useHealthStore = defineStore('health', {
  state: () => ({
    health: null as HealthRead | null,
  }),
  actions: {
    refresh(): Promise<void> {
      const rt = getRuntime(this)
      if (rt.inFlight) return rt.inFlight
      rt.inFlight = (async () => {
        try {
          this.health = await getHealth()
        } catch {
          this.health = null
        } finally {
          rt.inFlight = null
        }
      })()
      return rt.inFlight
    },
    startPolling(): void {
      const rt = getRuntime(this)
      rt.subscribers += 1
      if (rt.timer === undefined) {
        void this.refresh()
        rt.timer = window.setInterval(() => {
          if (!document.hidden) void this.refresh()
        }, 30_000)
        rt.onVisibilityChange = () => {
          if (!document.hidden) void this.refresh()
        }
        document.addEventListener('visibilitychange', rt.onVisibilityChange)
      }
    },
    stopPolling(): void {
      const rt = getRuntime(this)
      rt.subscribers = Math.max(0, rt.subscribers - 1)
      if (rt.subscribers === 0) {
        if (rt.timer !== undefined) {
          window.clearInterval(rt.timer)
          rt.timer = undefined
        }
        if (rt.onVisibilityChange) {
          document.removeEventListener('visibilitychange', rt.onVisibilityChange)
          rt.onVisibilityChange = null
        }
      }
    },
  },
})
