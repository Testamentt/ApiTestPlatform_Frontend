// 本项目编码格式：UTF-8（无 BOM）。
// Axios 统一封装。why：鉴权注入、响应解包、错误分类收敛到单一边界，
// 业务代码不裸调 axios（统一封装，收敛鉴权、解包与错误处理）。
import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import { ElMessage } from 'element-plus'
import { useUserStore } from '@/stores/user'
import router from '@/router'
import type { ApiResponse, HealthRead } from '@/types'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** 静默错误：探活等后台请求失败时不弹全局错误 toast */
    silentError?: boolean
  }
}

/** 前端统一业务错误（携带后端 code，供页面按 code 分支） */
export class ApiRequestError extends Error {
  readonly code: string
  readonly detail: unknown

  constructor(code: string, message: string, detail?: unknown) {
    super(message)
    this.name = 'ApiRequestError'
    this.code = code
    this.detail = detail
  }
}

export const http: AxiosInstance = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || '/api/v1',
  timeout: 15_000,
})

/** 请求拦截：存在 token 时注入 Bearer 头（/health 免鉴权，带过去后端也忽略） */
export function attachToken(config: InternalAxiosRequestConfig): InternalAxiosRequestConfig {
  const userStore = useUserStore()
  if (userStore.token) {
    config.headers.set('Authorization', `Bearer ${userStore.token}`)
  }
  return config
}

/** 响应解包：ApiResponse 取 data；health 等非包装响应原样透传。
 * why：后端所有业务端点包 {code, message, data}，只有 /health 直接返回裸对象，
 * 以"是否有 code 字段"区分，避免为单个端点再开一条裸通道。
 * 泛型 T 由调用方（request<T>）指定，消除拦截器里 AxiosResponse 双断言。 */
export function unwrapResponse<T = unknown>(response: AxiosResponse): T {
  const body = response.data
  if (body == null || typeof body !== 'object' || !('code' in body)) {
    return body as T
  }
  const res = body as ApiResponse<T>
  if (res.code !== 0) {
    throw new ApiRequestError(String(res.code), res.message || '接口返回异常')
  }
  return res.data
}

/** 状态码兜底文案（FastAPI 422 返回的是 detail 数组而非 {code,message}，故需兜底） */
function defaultMessage(status?: number): string {
  switch (status) {
    case 401:
      return '缺少或无效的访问令牌'
    case 403:
      return '令牌无效，无权访问'
    case 404:
      return '资源不存在'
    case 413:
      return '请求体超过大小上限'
    case 422:
      return '请求参数校验失败，请检查输入'
    case 429:
      return '请求过于频繁，请稍后再试'
    case 500:
      return '服务器内部错误'
    default:
      return '网络异常，请确认后端服务已启动'
  }
}

/** 兼容 responseType: 'text' 时服务端仍返回 JSON 错误串的场景 */
function parseErrorBody(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>
    } catch {
      return null
    }
  }
  return null
}

function formatErrorDetail(detail: unknown): string | undefined {
  if (typeof detail === 'string') {
    const trimmed = detail.trim()
    return trimmed || undefined
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const parts = detail
      .slice(0, 3)
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object') {
          const obj = item as { loc?: unknown[]; msg?: unknown }
          const loc = Array.isArray(obj.loc)
            ? obj.loc.filter((seg) => seg !== 'body').join('.')
            : ''
          const msg = typeof obj.msg === 'string' ? obj.msg : ''
          if (loc && msg) return `${loc}: ${msg}`
          return msg || loc
        }
        return ''
      })
      .filter(Boolean)
    if (parts.length > 0) {
      return detail.length > 3 ? `${parts.join('；')} 等 ${detail.length} 项` : parts.join('；')
    }
  }
  return undefined
}

/** 优先取后端业务 message 与 detail（兼容 {code, message, detail} 与 FastAPI 422 {detail: [...]}） */
function extractBizMessage(error: AxiosError): string | undefined {
  const body = parseErrorBody(error.response?.data)
  if (!body) return undefined
  const rawMsg = typeof body.message === 'string' ? body.message.trim() : ''
  const detailText = formatErrorDetail(body.detail)
  if (rawMsg && detailText && detailText !== rawMsg && !rawMsg.includes(detailText)) {
    return `${rawMsg}（${detailText}）`
  }
  if (rawMsg) return rawMsg
  if (detailText) return detailText
  return undefined
}

/** 响应错误：401/403 清 token + 跳仪表盘引导重新配置；其余统一 toast + reject */
export function handleResponseError(error: AxiosError): Promise<never> {
  const status = error.response?.status
  const body = parseErrorBody(error.response?.data)
  const detail = body?.detail
  const message = extractBizMessage(error) ?? defaultMessage(status)
  const silent = Boolean(error.config?.silentError)

  if (status === 401 || status === 403) {
    const userStore = useUserStore()
    if (userStore.token) userStore.clearToken()
    if (!silent) ElMessage.error(message)
    if (router.currentRoute.value.path !== '/dashboard') {
      void router.push({ path: '/dashboard', query: { needToken: '1' } })
    }
    return Promise.reject(
      new ApiRequestError(status === 401 ? 'AUTH_REQUIRED' : 'AUTH_INVALID', message, detail),
    )
  }

  if (!silent) ElMessage.error(message)
  const code = extractCode(error) ?? `HTTP_${status ?? 'NETWORK'}`
  return Promise.reject(new ApiRequestError(code, message, detail))
}

function extractCode(error: AxiosError): string | undefined {
  const body = parseErrorBody(error.response?.data)
  if (body && typeof body.code === 'string') {
    return body.code
  }
  return undefined
}

http.interceptors.request.use(attachToken)
// 错误处理留在拦截器（跳转/toast/reject 单点）；成功解包收敛到 request<T>()——
// why：拦截器内解包后返回非 AxiosResponse 需双断言 hack，
// 移入类型化入口后 Promise<T> 由泛型推导，无任何类型断言。
http.interceptors.response.use(
  (response) => response,
  (error) => handleResponseError(error),
)

// ---------- 类型化请求快捷方法 ----------

async function request<T>(config: AxiosRequestConfig): Promise<T> {
  const response = await http.request<unknown>(config)
  return unwrapResponse<T>(response)
}

export function apiGet<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  return request<T>({ ...config, method: 'GET', url })
}

export function apiPost<T>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<T> {
  return request<T>({ ...config, method: 'POST', url, data })
}

export function apiPut<T>(url: string, data?: unknown): Promise<T> {
  return request<T>({ method: 'PUT', url, data })
}

export function apiDelete<T = void>(url: string): Promise<T> {
  return request<T>({ method: 'DELETE', url })
}

/** 健康检查（免鉴权，部署探针语义；DB down 返回 503 时仍读取降级体，网络失败静默不刷屏 toast） */
export function getHealth(): Promise<HealthRead> {
  return apiGet<HealthRead>('/health', {
    silentError: true,
    validateStatus: (status) => status === 200 || status === 503,
  })
}
