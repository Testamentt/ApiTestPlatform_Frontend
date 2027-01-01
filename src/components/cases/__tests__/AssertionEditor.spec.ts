// 本项目编码格式：UTF-8（无 BOM）。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import AssertionEditor from '@/components/cases/AssertionEditor.vue'

const messageError = vi.hoisted(() => vi.fn())

vi.mock('element-plus', () => ({
  ElMessage: { error: messageError },
}))

const ButtonStub = defineComponent({
  emits: ['click'],
  setup(_p, { slots, emit }) {
    return () => h('button', { type: 'button', onClick: () => emit('click') }, slots.default?.())
  },
})

const InputStub = defineComponent({
  props: {
    modelValue: { type: String, default: '' },
    type: { type: String, default: 'text' },
    size: { type: String, default: '' },
    placeholder: { type: String, default: '' },
  },
  emits: ['update:modelValue', 'input'],
  setup(props, { emit }) {
    return () =>
      h(props.type === 'textarea' ? 'textarea' : 'input', {
        value: props.modelValue,
        onInput: (e: Event) => {
          const val = (e.target as HTMLInputElement).value
          emit('update:modelValue', val)
          emit('input', val)
        },
      })
  },
})

const SelectStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue', 'change'],
  setup(props, { emit, slots }) {
    return () =>
      h(
        'select',
        {
          value: props.modelValue,
          onChange: (e: Event) => {
            const val = (e.target as HTMLSelectElement).value
            emit('update:modelValue', val)
            emit('change', val)
          },
        },
        slots.default?.(),
      )
  },
})

const OptionStub = defineComponent({
  props: {
    label: { type: String, default: '' },
    value: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
  },
  setup(props) {
    return () => h('option', { value: props.value, disabled: props.disabled }, props.label)
  },
})

function mountEditor(initial: unknown[] | null = null, availableVars?: string[]) {
  return mount(AssertionEditor, {
    props: { modelValue: initial, availableVars },
    global: {
      stubs: {
        'el-button': ButtonStub,
        'el-input': InputStub,
        'el-select': SelectStub,
        'el-option': OptionStub,
      },
    },
  })
}

describe('AssertionEditor 组件', () => {
  beforeEach(() => {
    messageError.mockReset()
  })

  it('快捷路径添加断言并同步发射 update:modelValue', async () => {
    const wrapper = mountEditor([])
    await flushPromises()

    const chip = wrapper.findAll('.preset-chip').find((n) => n.text().includes('status_code'))
    expect(chip).toBeTruthy()
    await chip!.trigger('click')

    const emitted = wrapper.emitted('update:modelValue')
    expect(emitted).toBeTruthy()
    expect(emitted![emitted!.length - 1][0]).toEqual([
      { path: 'status_code', op: 'eq', value: 200 },
    ])
  })

  it('JSON 模式输入非法文本时发射 validity-change(false) 且拒绝切回表单', async () => {
    const wrapper = mountEditor([{ path: 'status_code', op: 'eq', value: 200 }])
    await flushPromises()

    const jsonBtn = wrapper.findAll('button').find((n) => n.text().includes('JSON 源码'))
    await jsonBtn!.trigger('click')

    const textarea = wrapper.find('textarea')
    expect(textarea.exists()).toBe(true)

    await textarea.setValue('[bad json')
    const validEvents = wrapper.emitted('validity-change')!
    expect(validEvents[validEvents.length - 1][0]).toBe(false)

    const formBtn = wrapper.findAll('button').find((n) => n.text().includes('表单模式'))
    await formBtn!.trigger('click')
    expect(messageError).toHaveBeenCalled()
    expect(wrapper.find('textarea').exists()).toBe(true)
  })

  it('路径与操作符联动：按路径禁用不兼容操作符并自动切换兼容默认值与值类型', async () => {
    const wrapper = mountEditor([])
    await flushPromises()

    const elapsedChip = wrapper.findAll('.preset-chip').find((n) => n.text().includes('elapsed_ms'))
    await elapsedChip!.trigger('click')
    await flushPromises()

    const eqOpt = wrapper.findAll('option').find((o) => o.attributes('value') === 'eq')
    expect(eqOpt?.attributes('disabled')).toBeDefined()

    const emitted = wrapper.emitted('update:modelValue')!
    expect(emitted[emitted.length - 1][0]).toEqual([{ path: 'elapsed_ms', op: 'lt', value: 500 }])

    // 将第一行 path 改为 $ 时自动重置为 schema + json 类型
    const pathInput = wrapper.find('.assertion-row__path input')
    await pathInput.setValue('$')
    await flushPromises()
    const afterRoot = wrapper.emitted('update:modelValue')!
    expect(afterRoot[afterRoot.length - 1][0]).toEqual([
      { path: '$', op: 'schema', value: { type: 'object' } },
    ])
  })

  it('传入 availableVars 时允许一键插入 {{var}} 模板并发射合法断言', async () => {
    const wrapper = mountEditor([{ path: 'data.id', op: 'eq', value: '' }], ['order_id'])
    await flushPromises()

    const chip = wrapper.findAll('.var-chip').find((n) => n.text().includes('order_id'))
    expect(chip).toBeTruthy()
    await chip!.trigger('click')
    await flushPromises()

    const emitted = wrapper.emitted('update:modelValue')!
    expect(emitted[emitted.length - 1][0]).toEqual([
      { path: 'data.id', op: 'eq', value: '{{order_id}}' },
    ])
  })

  it('status_code 断言不展示 {{var}} 快捷按钮，且父组件回传同值不重置输入态', async () => {
    const wrapper = mountEditor([{ path: 'status_code', op: 'eq', value: 200 }], ['order_id'])
    await flushPromises()
    expect(wrapper.findAll('.var-chip')).toHaveLength(0)

    // 模拟输入小数 10. 时父组件回传解析后的 10，不得把输入框回弹抹掉小数点
    await wrapper.setProps({ modelValue: [{ path: 'data.price', op: 'eq', value: 10 }] })
    await flushPromises()
    const valInput = wrapper.find('input.assertion-row__val')
    await valInput.setValue('10.')
    await wrapper.setProps({ modelValue: [{ path: 'data.price', op: 'eq', value: 10 }] })
    await flushPromises()
    expect((valInput.element as HTMLInputElement).value).toBe('10.')
  })

  it('值为 null 类型时点击 {{var}} 快捷按钮直接替换为模板而非拼接 null{{var}}', async () => {
    const wrapper = mountEditor([{ path: 'data.id', op: 'eq', value: null }], ['order_id'])
    await flushPromises()

    const chip = wrapper.findAll('.var-chip').find((n) => n.text().includes('order_id'))
    expect(chip).toBeTruthy()
    await chip!.trigger('click')
    await flushPromises()

    const emitted = wrapper.emitted('update:modelValue')!
    expect(emitted[emitted.length - 1][0]).toEqual([
      { path: 'data.id', op: 'eq', value: '{{order_id}}' },
    ])
  })
})
