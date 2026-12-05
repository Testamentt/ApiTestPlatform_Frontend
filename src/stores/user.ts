// 本项目编码格式：UTF-8（无 BOM）。
import { defineStore } from 'pinia'

// why：token 是唯一鉴权凭证，只允许**运行时输入**（顶栏「令牌」），存 localStorage 供刷新后复用。
// why 不再回退到 import.meta.env.VITE_API_TOKEN：`import.meta.env.*` 会被 Vite 在构建期
// 静态替换成字面量，一旦 .env 里有值，token 就会被写进 dist 的 JS 文件——任何能打开页面的人
// 都能从 bundle 里提取它调用全部业务接口。凭证进构建产物比「首次要手动填一次」危险得多。
const STORAGE_KEY = 'testplatform_token'

function loadToken(): string {
  return localStorage.getItem(STORAGE_KEY) ?? ''
}

export const useUserStore = defineStore('user', {
  state: () => ({
    token: loadToken(),
  }),
  getters: {
    hasToken: (state) => Boolean(state.token),
  },
  actions: {
    setToken(token: string) {
      this.token = token
      localStorage.setItem(STORAGE_KEY, token)
    },
    clearToken() {
      this.token = ''
      localStorage.removeItem(STORAGE_KEY)
    },
  },
})
