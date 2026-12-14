// 本项目编码格式：UTF-8（无 BOM）。
// 共享后端健康状态 Store：AppLayout 与 Dashboard 共用一份状态与单一定时器，消除重复轮询。
import { defineStore } from 'pinia'
import { getHealth } from '@/api'
import type { HealthRead } from '@/types'

let healthTimer: number | undefined
let inFlight: Promise<void> | null = null
let subscribers = 0

export const useHealthStore = defineStore('health', {
  state: () => ({
    health: null as HealthRead | null,
  }),
  actions: {
    refresh(): Promise<void> {
      if (inFlight) return inFlight
      inFlight = getHealth()
        .then((data) => {
          this.health = data
        })
        .catch(() => {
          this.health = null
        })
        .finally(() => {
          inFlight = null
        })
      return inFlight
    },
    startPolling(): void {
      subscribers += 1
      if (healthTimer === undefined) {
        void this.refresh()
        healthTimer = window.setInterval(() => {
          if (!document.hidden) void this.refresh()
        }, 30_000)
      }
    },
    stopPolling(): void {
      subscribers = Math.max(0, subscribers - 1)
      if (subscribers === 0 && healthTimer !== undefined) {
        window.clearInterval(healthTimer)
        healthTimer = undefined
      }
    },
  },
})
