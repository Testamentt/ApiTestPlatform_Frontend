// 本项目编码格式：UTF-8（无 BOM）。
import { defineStore } from 'pinia'

// why：token 是唯一鉴权凭证，只允许**运行时输入**（顶栏「令牌」），存 localStorage 供刷新后复用。
// why 不再回退到 import.meta.env.VITE_API_TOKEN：`import.meta.env.*` 会被 Vite 在构建期
// 静态替换成字面量，一旦 .env 里有值，token 就会被写进 dist 的 JS 文件——任何能打开页面的人
// 都能从 bundle 里提取它调用全部业务接口。凭证进构建产物比「首次要手动填一次」危险得多。
const STORAGE_KEY = 'testplatform_token'
const ASCII_TOKEN_RE = /^[!-~]+$/
const BEARER_PREFIX_RE = /^bearer\s+/i

/** 规范化用户粘贴的访问令牌：去首尾空白并剥离可选的 `Bearer ` 前缀 */
export function normalizeApiToken(raw: string): string {
  return raw.trimStart().replace(BEARER_PREFIX_RE, '').trim()
}

/** 校验令牌是否为非空可见 ASCII 串（排除空格、换行及非 ISO-8859-1 字符，防止请求头同步抛 TypeError） */
export function isValidApiToken(token: string): boolean {
  return ASCII_TOKEN_RE.test(token)
}

function safeGetStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // why：受限隐私模式或存储配额满时保留内存态会话，避免持久化失败阻断用户操作
  }
}

function safeRemoveStorage(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // why：与 safeSetStorage 对称，容忍受限浏览器环境下的 storage 访问异常
  }
}

function loadToken(): string {
  const raw = safeGetStorage(STORAGE_KEY)
  if (!raw) return ''
  if (!isValidApiToken(raw)) {
    // why：历史残留或被污染的非 ASCII 令牌会导致每次发请求同步抛 TypeError，启动时主动清理
    safeRemoveStorage(STORAGE_KEY)
    return ''
  }
  return raw
}

export const useUserStore = defineStore('user', {
  state: () => ({
    token: loadToken(),
  }),
  getters: {
    hasToken: (state) => Boolean(state.token),
  },
  actions: {
    setToken(token: string): boolean {
      const normalized = normalizeApiToken(token)
      if (!isValidApiToken(normalized)) return false
      this.token = normalized
      safeSetStorage(STORAGE_KEY, normalized)
      return true
    },
    clearToken() {
      this.token = ''
      safeRemoveStorage(STORAGE_KEY)
    },
  },
})
