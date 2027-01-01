// 本项目编码格式：UTF-8（无 BOM）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AxiosHeaders, type AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import {
  ApiRequestError,
  attachToken,
  getHealth,
  handleResponseError,
  http,
  isHealthRead,
  resetAuthToastDedup,
  unwrapResponse,
} from '@/api'
import { useUserStore } from '@/stores/user'

// why：拦截器依赖 ElMessage 与 router，测试中以 vi.mock 替换真实实现，避免 DOM/导航副作用
vi.mock('element-plus', () => ({
  ElMessage: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock('@/router', () => ({
  default: { push: vi.fn(), currentRoute: { value: { path: '/cases' } } },
}))

import { ElMessage } from 'element-plus'
import router from '@/router'

function makeConfig(extra: Partial<InternalAxiosRequestConfig> = {}): InternalAxiosRequestConfig {
  return { headers: new AxiosHeaders(), ...extra } as InternalAxiosRequestConfig
}

function makeError(partial: { status?: number; body?: unknown }): AxiosError {
  return {
    response:
      partial.status === undefined ? undefined : ({ status: partial.status, data: partial.body } as AxiosResponse),
  } as unknown as AxiosError
}

describe('attachToken', () => {
  it('有 token 时注入 Bearer 头', () => {
    setActivePinia(createPinia())
    useUserStore().setToken('secret')
    const config = makeConfig()
    attachToken(config)
    expect(config.headers.get('Authorization')).toBe('Bearer secret')
  })

  it('无 token 时不注入', () => {
    setActivePinia(createPinia())
    const config = makeConfig()
    attachToken(config)
    // AxiosHeaders.get 未命中时返回 undefined
    expect(config.headers.get('Authorization')).toBeUndefined()
  })

  it('skipAuth=true 时即使存在 token 也不注入 Authorization 头', () => {
    setActivePinia(createPinia())
    useUserStore().setToken('secret')
    const config = makeConfig({ skipAuth: true })
    attachToken(config)
    expect(config.headers.get('Authorization')).toBeUndefined()
  })

  it('内存中残留非法非 ASCII token 时跳过注入并清理，不抛 TypeError', () => {
    setActivePinia(createPinia())
    const store = useUserStore()
    store.token = '中文令牌'
    const config = makeConfig()
    expect(() => attachToken(config)).not.toThrow()
    expect(config.headers.get('Authorization')).toBeUndefined()
    expect(store.token).toBe('')
  })
})

describe('unwrapResponse', () => {
  it('ApiResponse 成功时解包返回 data', () => {
    const response = { data: { code: 0, message: 'ok', data: { id: 1 } } } as AxiosResponse
    expect(unwrapResponse(response)).toEqual({ id: 1 })
  })

  it('非包装响应（/health 等）原样透传', () => {
    const response = { data: { status: 'ok', db: 'up', redis: 'up' } } as AxiosResponse
    expect(unwrapResponse(response)).toEqual({ status: 'ok', db: 'up', redis: 'up' })
  })

  it('业务 code!=0 抛出 ApiRequestError', () => {
    const response = { data: { code: 1, message: 'boom' } } as AxiosResponse
    expect(() => unwrapResponse(response)).toThrow(ApiRequestError)
  })
})

describe('getHealth 与 isHealthRead 校验', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('合法探针响应通过校验，且请求配置启用 skipAuth 与 silentError', async () => {
    const requestSpy = vi.spyOn(http, 'request').mockResolvedValueOnce({
      status: 200,
      data: { status: 'ok', db: 'up', redis: 'up', worker: 'up', queue_depth: 0 },
    } as AxiosResponse)

    const result = await getHealth()
    expect(result).toEqual({ status: 'ok', db: 'up', redis: 'up', worker: 'up', queue_depth: 0 })
    const passedConfig = requestSpy.mock.calls[0][0]
    expect(passedConfig.url).toBe('/health')
    expect(passedConfig.skipAuth).toBe(true)
    expect(passedConfig.silentError).toBe(true)
    expect(passedConfig.validateStatus?.(200)).toBe(true)
    expect(passedConfig.validateStatus?.(503)).toBe(true)
    expect(passedConfig.validateStatus?.(500)).toBe(false)
  })

  it('反代返回 HTML 错误页或结构残缺对象时抛出 HEALTH_INVALID', async () => {
    vi.spyOn(http, 'request')
      .mockResolvedValueOnce({
        status: 503,
        data: '<html><body>503 Service Temporarily Unavailable</body></html>',
      } as AxiosResponse)
      .mockResolvedValueOnce({
        status: 200,
        data: { status: 'ok', db: 'invalid', redis: 'up' },
      } as AxiosResponse)

    await expect(getHealth()).rejects.toMatchObject({ code: 'HEALTH_INVALID' })
    await expect(getHealth()).rejects.toMatchObject({ code: 'HEALTH_INVALID' })

    expect(isHealthRead(null)).toBe(false)
    expect(isHealthRead([])).toBe(false)
    expect(isHealthRead({ status: 'degraded', db: 'down', redis: 'up' })).toBe(true)
  })
})

describe('handleResponseError', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetAuthToastDedup()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('401 清除 token、提示并跳转仪表盘引导重新配置', async () => {
    const store = useUserStore()
    store.setToken('bad-token')
    await expect(
      handleResponseError(makeError({ status: 401, body: { code: 'AUTH_REQUIRED', message: '缺少 Bearer Token' } })),
    ).rejects.toBeInstanceOf(ApiRequestError)
    expect(store.token).toBe('')
    expect(router.push).toHaveBeenCalledWith({ path: '/dashboard', query: { needToken: '1' } })
    expect(ElMessage.error).toHaveBeenCalled()
  })

  it('403 同样清除 token 并按 AUTH_INVALID 处理', async () => {
    const store = useUserStore()
    store.setToken('bad-token')
    await expect(
      handleResponseError(makeError({ status: 403, body: { code: 'AUTH_INVALID', message: 'Token 无效' } })),
    ).rejects.toMatchObject({ code: 'AUTH_INVALID' })
    expect(store.token).toBe('')
  })

  it('短窗口内重复 401/403 去重不刷屏，窗口过后恢复提示', async () => {
    vi.useFakeTimers()
    const err = () =>
      makeError({ status: 401, body: { code: 'AUTH_REQUIRED', message: '缺少 Bearer Token' } })

    await expect(handleResponseError(err())).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
    await expect(handleResponseError(err())).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
    await expect(handleResponseError(err())).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
    expect(ElMessage.error).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(3_000)
    await expect(handleResponseError(err())).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
    expect(ElMessage.error).toHaveBeenCalledTimes(2)
  })

  it('业务 400 保留 token，仅提示并 reject（不跳转）', async () => {
    const store = useUserStore()
    store.setToken('good-token')
    await expect(
      handleResponseError(makeError({ status: 400, body: { code: 'DRAFT_NOT_EXECUTABLE', message: '草稿不可执行' } })),
    ).rejects.toMatchObject({ code: 'DRAFT_NOT_EXECUTABLE' })
    expect(store.token).toBe('good-token')
    expect(router.push).not.toHaveBeenCalled()
    expect(ElMessage.error).toHaveBeenCalledWith('草稿不可执行')
  })

  it('网络错误（无 response）用兜底文案与 HTTP_NETWORK code', async () => {
    await expect(handleResponseError(makeError({}))).rejects.toMatchObject({ code: 'HTTP_NETWORK' })
    expect(ElMessage.error).toHaveBeenCalled()
  })

  it('422（FastAPI detail 数组，无业务 message）提取字段校验明细并保留 detail', async () => {
    await expect(
      handleResponseError(
        makeError({ status: 422, body: { detail: [{ loc: ['body', 'name'], msg: 'field required' }] } }),
      ),
    ).rejects.toMatchObject({
      code: 'HTTP_422',
      message: 'name: field required',
      detail: [{ loc: ['body', 'name'], msg: 'field required' }],
    })
    expect(ElMessage.error).toHaveBeenCalledWith('name: field required')
  })

  it('422（后端 REQUEST_VALIDATION_ERROR 单条与超 3 条截断）正确格式化 field/message', async () => {
    const singleDetail = [{ field: 'path', message: 'path 必须以 / 开头', type: 'value_error' }]
    await expect(
      handleResponseError(
        makeError({
          status: 422,
          body: {
            code: 'REQUEST_VALIDATION_ERROR',
            message: '请求参数校验失败',
            detail: singleDetail,
          },
        }),
      ),
    ).rejects.toMatchObject({
      code: 'REQUEST_VALIDATION_ERROR',
      message: '请求参数校验失败（path: path 必须以 / 开头）',
      detail: singleDetail,
    })

    const manyDetails = [
      { field: 'name', message: '必填', type: 'missing' },
      { field: 'method', message: '非法方法', type: 'literal_error' },
      { field: 'path', message: '须以 / 开头', type: 'value_error' },
      { field: 'operation_id', message: '必填', type: 'missing' },
      { field: 'expected_status', message: '超出范围', type: 'less_than_equal' },
    ]
    await expect(
      handleResponseError(
        makeError({
          status: 422,
          body: {
            code: 'REQUEST_VALIDATION_ERROR',
            message: '请求参数校验失败',
            detail: manyDetails,
          },
        }),
      ),
    ).rejects.toMatchObject({
      code: 'REQUEST_VALIDATION_ERROR',
      message: '请求参数校验失败（name: 必填；method: 非法方法；path: 须以 / 开头 等 5 项）',
      detail: manyDetails,
    })
  })

  it('responseType=text 返回 JSON 错误字符串时也能解析业务 code 与 detail', async () => {
    await expect(
      handleResponseError(
        makeError({
          status: 404,
          body: JSON.stringify({ code: 'REPORT_NOT_FOUND', message: '报告不存在', detail: '尚未落盘' }),
        }),
      ),
    ).rejects.toMatchObject({
      code: 'REPORT_NOT_FOUND',
      message: '报告不存在（尚未落盘）',
      detail: '尚未落盘',
    })
    expect(ElMessage.error).toHaveBeenCalledWith('报告不存在（尚未落盘）')
  })

  it('413 请求体过大给出明确兜底文案；silentError 时不弹全局 toast', async () => {
    await expect(handleResponseError(makeError({ status: 413 }))).rejects.toMatchObject({
      code: 'HTTP_413',
      message: '请求体超过大小上限',
    })
    vi.clearAllMocks()

    const silentErr = {
      config: { silentError: true },
      response: undefined,
    } as unknown as AxiosError
    await expect(handleResponseError(silentErr)).rejects.toMatchObject({ code: 'HTTP_NETWORK' })
    expect(ElMessage.error).not.toHaveBeenCalled()
  })
})
