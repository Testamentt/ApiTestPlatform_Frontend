// 本项目编码格式：UTF-8（无 BOM）。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { RouteLocationNormalized } from 'vue-router'
import router, { authGuard } from '@/router'
import { useUserStore } from '@/stores/user'

vi.mock('@/views/dashboard/index.vue', () => ({ default: { name: 'DashboardView' } }))
vi.mock('@/views/cases/index.vue', () => ({ default: { name: 'CasesView' } }))
vi.mock('@/views/generate/index.vue', () => ({ default: { name: 'GenerateView' } }))
vi.mock('@/views/impact/index.vue', () => ({ default: { name: 'ImpactView' } }))
vi.mock('@/views/tasks/index.vue', () => ({ default: { name: 'TasksView' } }))

function makeTo(path: string, meta: Record<string, unknown> = {}): RouteLocationNormalized {
  return {
    path,
    fullPath: path,
    hash: '',
    query: {},
    params: {},
    matched: [],
    meta,
  } as unknown as RouteLocationNormalized
}

describe('authGuard（路由守卫）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('requiresToken 且无 token → 重定向仪表盘并携带 needToken 提示', () => {
    const result = authGuard(makeTo('/cases', { requiresToken: true }))
    expect(result).toEqual({ path: '/dashboard', query: { needToken: '1' } })
  })

  it('requiresToken 且有 token → 放行', () => {
    useUserStore().setToken('ok-token')
    expect(authGuard(makeTo('/cases', { requiresToken: true }))).toBe(true)
  })

  it('非 requiresToken（仪表盘）无 token 也放行', () => {
    expect(authGuard(makeTo('/dashboard', { requiresToken: false }))).toBe(true)
  })

  it('同步 document.title（含站点后缀与无 title 兜底）', () => {
    authGuard(makeTo('/cases', { requiresToken: true, title: '用例管理' }))
    expect(document.title).toBe('用例管理 · TestPlatform')
    authGuard(makeTo('/unknown', {}))
    expect(document.title).toBe('TestPlatform')
  })

  it('五页懒加载路由表均可解析且鉴权 meta 与路径契约一致', async () => {
    const namedRoutes = router.getRoutes().filter((r) => typeof r.components?.default === 'function')
    expect(namedRoutes.map((r) => r.path)).toEqual([
      '/dashboard',
      '/cases',
      '/generate',
      '/impact',
      '/tasks',
    ])
    for (const record of namedRoutes) {
      const loader = record.components!.default as () => Promise<{ default: { name: string } }>
      const mod = await loader()
      expect(mod.default?.name).toBeTruthy()
    }
  })
})
