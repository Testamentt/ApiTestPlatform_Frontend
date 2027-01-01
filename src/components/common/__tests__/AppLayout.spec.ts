// 本项目编码格式：UTF-8（无 BOM）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, reactive } from 'vue'
import AppLayout from '@/components/common/AppLayout.vue'
import { useHealthStore } from '@/stores/health'
import { useUserStore } from '@/stores/user'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  getHealth: vi.fn(),
  messageSuccess: vi.fn(),
  messageWarning: vi.fn(),
}))

const mockRoute = reactive<{ path: string; meta: { title?: string; requiresToken?: boolean } }>({
  path: '/cases',
  meta: { title: '用例管理', requiresToken: true },
})

vi.mock('vue-router', () => ({
  useRoute: () => mockRoute,
  useRouter: () => ({ push: mocks.push }),
}))

vi.mock('@/api', () => ({
  getHealth: mocks.getHealth,
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    success: mocks.messageSuccess,
    warning: mocks.messageWarning,
    error: vi.fn(),
    info: vi.fn(),
  },
}))

const ButtonStub = defineComponent({
  emits: ['click'],
  setup(_, { slots, emit, attrs }) {
    return () =>
      h(
        'button',
        { type: 'button', class: attrs.class, onClick: () => emit('click') },
        slots.default?.(),
      )
  },
})

const DialogStub = defineComponent({
  props: { modelValue: Boolean, title: String },
  emits: ['update:modelValue'],
  setup(props, { slots }) {
    return () =>
      props.modelValue
        ? h('div', { class: 'dialog-stub' }, [
            h('div', { class: 'dialog-body' }, slots.default?.()),
            h('div', { class: 'dialog-footer' }, slots.footer?.()),
          ])
        : null
  },
})

const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h('input', {
        class: 'token-input-stub',
        value: props.modelValue,
        onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value),
      })
  },
})

function mountLayout() {
  return mount(AppLayout, {
    slots: { default: '<div class="page-slot">主体内容</div>' },
    global: {
      stubs: {
        RouterLink: {
          props: ['to'],
          template: '<a :href="to"><slot /></a>',
        },
        'el-tooltip': { template: '<div><slot /></div>' },
        'el-button': ButtonStub,
        'el-dialog': DialogStub,
        'el-input': InputStub,
      },
    },
  })
}

describe('AppLayout 组件', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockRoute.path = '/cases'
    mockRoute.meta = { title: '用例管理', requiresToken: true }
    mocks.getHealth.mockResolvedValue({
      status: 'ok',
      db: 'up',
      redis: 'up',
      worker: 'up',
      queue_depth: 0,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('挂载启动健康轮询、卸载停止轮询，并渲染离线/就绪/降级状态条', async () => {
    const healthStore = useHealthStore()
    const startSpy = vi.spyOn(healthStore, 'startPolling')
    const stopSpy = vi.spyOn(healthStore, 'stopPolling')

    const wrapper = mountLayout()
    expect(startSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.page-slot').text()).toBe('主体内容')
    expect(wrapper.find('.topbar__page').text()).toBe('用例管理')

    // 初始未拿到健康数据时显示离线且不展示顶部状态条
    healthStore.health = null
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.health').text()).toContain('后端离线')
    expect(wrapper.find('.health-strip').exists()).toBe(false)

    // 全部就绪时展示 4 颗正常指示点
    healthStore.health = { status: 'ok', db: 'up', redis: 'up', worker: 'up', queue_depth: 0 }
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.health').text()).toContain('系统就绪')
    expect(wrapper.findAll('.health-strip__dot.is-ok')).toHaveLength(4)

    // Worker 忙碌（solo 长任务期）保持系统就绪与 4 颗正常指示点
    healthStore.health = { status: 'ok', db: 'up', redis: 'up', worker: 'busy', queue_depth: 1 }
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.health').text()).toContain('系统就绪')
    expect(wrapper.findAll('.health-strip__dot.is-ok')).toHaveLength(4)

    // DB 与 Worker 异常时显示服务降级
    healthStore.health = { status: 'degraded', db: 'down', redis: 'up', worker: 'down' }
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.health').text()).toContain('服务降级')
    expect(wrapper.findAll('.health-strip__dot.is-ok')).toHaveLength(1)
    expect(wrapper.findAll('.health-strip__dot.is-down')).toHaveLength(3)

    wrapper.unmount()
    expect(stopSpy).toHaveBeenCalledTimes(1)
  })

  it('点击 API 文档按钮通过 window.open 打开 /docs', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const wrapper = mountLayout()

    const docsBtn = wrapper.findAll('button').find((b) => b.text().includes('API 文档'))!
    await docsBtn.trigger('click')
    expect(openSpy).toHaveBeenCalledWith('/docs', '_blank', 'noopener')

    wrapper.unmount()
  })

  it('令牌弹窗拦截空值与非法非 ASCII 字符，仅合法 ASCII 令牌允许保存并支持清除跳转', async () => {
    const userStore = useUserStore()
    const wrapper = mountLayout()

    expect(wrapper.find('.topbar__token-state').text()).toBe('未配置')

    // 打开令牌弹窗
    const tokenBtn = wrapper.findAll('button').find((b) => b.text().includes('令牌'))!
    await tokenBtn.trigger('click')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)

    const saveBtn = () => wrapper.findAll('.dialog-footer button').find((b) => b.text() === '保存')!

    // 空白令牌被拦截
    await wrapper.find('.token-input-stub').setValue('   ')
    await saveBtn().trigger('click')
    expect(mocks.messageWarning).toHaveBeenCalledWith('令牌不能为空')
    expect(userStore.token).toBe('')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)

    // 含中文或空格的非打印 ASCII 令牌被拦截
    mocks.messageWarning.mockClear()
    await wrapper.find('.token-input-stub').setValue('中文令牌')
    await saveBtn().trigger('click')
    expect(mocks.messageWarning).toHaveBeenCalledWith(expect.stringContaining('ASCII'))
    expect(userStore.token).toBe('')
    expect(wrapper.find('.dialog-stub').exists()).toBe(true)

    mocks.messageWarning.mockClear()
    await wrapper.find('.token-input-stub').setValue('bad token with space')
    await saveBtn().trigger('click')
    expect(mocks.messageWarning).toHaveBeenCalledWith(expect.stringContaining('ASCII'))
    expect(userStore.token).toBe('')

    // 粘贴带 Bearer 前缀的令牌自动剥离前缀并保存
    await wrapper.find('.token-input-stub').setValue('  Bearer pasted-bearer-token  ')
    await saveBtn().trigger('click')
    expect(userStore.token).toBe('pasted-bearer-token')
    expect(mocks.messageSuccess).toHaveBeenCalledWith('令牌已更新')
    expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    expect(wrapper.find('.topbar__token-state').text()).toBe('已配置')

    // 重新打开弹窗，合法 ASCII 令牌保存成功并关闭弹窗
    await tokenBtn.trigger('click')
    await wrapper.find('.token-input-stub').setValue('  valid-ascii-token_123  ')
    await saveBtn().trigger('click')
    expect(userStore.token).toBe('valid-ascii-token_123')
    expect(mocks.messageSuccess).toHaveBeenCalledWith('令牌已更新')
    expect(wrapper.find('.dialog-stub').exists()).toBe(false)
    expect(wrapper.find('.topbar__token-state').text()).toBe('已配置')

    // 重新打开弹窗并清除令牌：受保护页面触发回跳仪表盘
    await tokenBtn.trigger('click')
    const clearBtn = wrapper
      .findAll('.dialog-footer button')
      .find((b) => b.text() === '清除令牌')!
    await clearBtn.trigger('click')
    expect(userStore.token).toBe('')
    expect(mocks.messageSuccess).toHaveBeenCalledWith('令牌已清除')
    expect(mocks.push).toHaveBeenCalledWith({ path: '/dashboard', query: { needToken: '1' } })

    wrapper.unmount()
  })
})
