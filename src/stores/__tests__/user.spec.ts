// 本项目编码格式：UTF-8（无 BOM）。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { isValidApiToken, normalizeApiToken, useUserStore } from '@/stores/user'

const STORAGE_KEY = 'testplatform_token'

describe('useUserStore（token 持久化与安全校验）', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('isValidApiToken 仅允许非空可见 ASCII 字符', () => {
    expect(isValidApiToken('testplatform-dev-token')).toBe(true)
    expect(isValidApiToken('abc_123.XYZ!~')).toBe(true)
    expect(isValidApiToken('')).toBe(false)
    expect(isValidApiToken('   ')).toBe(false)
    expect(isValidApiToken('has space')).toBe(false)
    expect(isValidApiToken('line1\nline2')).toBe(false)
    expect(isValidApiToken('中文令牌')).toBe(false)
  })

  it('初始无 token 时 hasToken=false', () => {
    setActivePinia(createPinia())
    const store = useUserStore()
    expect(store.token).toBe('')
    expect(store.hasToken).toBe(false)
  })

  it('normalizeApiToken 自动剥离可选 Bearer 前缀与首尾空白，并由 setToken 透传保存', () => {
    expect(normalizeApiToken('  Bearer testplatform-dev-token  ')).toBe('testplatform-dev-token')
    expect(normalizeApiToken('bearer   abc_123')).toBe('abc_123')
    expect(normalizeApiToken('Bearer   ')).toBe('')

    setActivePinia(createPinia())
    const store = useUserStore()
    expect(store.setToken('Bearer pasted-token-01')).toBe(true)
    expect(store.token).toBe('pasted-token-01')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('pasted-token-01')
    expect(store.setToken('Bearer bad\u200btoken')).toBe(false)
  })

  it('setToken 写入合法令牌到 store 与 localStorage，拒绝非法令牌', () => {
    setActivePinia(createPinia())
    const store = useUserStore()
    expect(store.setToken('secret-token')).toBe(true)
    expect(store.token).toBe('secret-token')
    expect(store.hasToken).toBe(true)
    expect(localStorage.getItem(STORAGE_KEY)).toBe('secret-token')

    expect(store.setToken('中文令牌')).toBe(false)
    expect(store.setToken('bad token')).toBe(false)
    expect(store.token).toBe('secret-token')
    expect(localStorage.getItem(STORAGE_KEY)).toBe('secret-token')
  })

  it('clearToken 同时清除 store 与 localStorage', () => {
    setActivePinia(createPinia())
    const store = useUserStore()
    store.setToken('secret-token')
    store.clearToken()
    expect(store.token).toBe('')
    expect(store.hasToken).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('刷新场景：重建 store 从 localStorage 恢复合法 token，丢弃被污染的非法 token', () => {
    localStorage.setItem(STORAGE_KEY, 'persisted-token')
    setActivePinia(createPinia())
    const store = useUserStore()
    expect(store.token).toBe('persisted-token')
    expect(store.hasToken).toBe(true)

    localStorage.setItem(STORAGE_KEY, '污染令牌\r\nX-Injected: 1')
    setActivePinia(createPinia())
    const cleanedStore = useUserStore()
    expect(cleanedStore.token).toBe('')
    expect(cleanedStore.hasToken).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('localStorage 受限抛异常时优雅降级不崩溃', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota', 'QuotaExceededError')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })

    setActivePinia(createPinia())
    const store = useUserStore()
    expect(store.token).toBe('')
    expect(() => store.setToken('valid-token')).not.toThrow()
    expect(store.token).toBe('valid-token')
    expect(() => store.clearToken()).not.toThrow()
    expect(store.token).toBe('')
  })
})
