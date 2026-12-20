// 本项目编码格式：UTF-8（无 BOM）。
import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import StepEditor from '@/components/cases/StepEditor.vue'
import { createDefaultStep } from '@/utils/steps'

const ButtonStub = defineComponent({
  props: { disabled: Boolean },
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () =>
      h('button', { type: 'button', disabled: props.disabled, onClick: () => emit('click') }, slots.default?.())
  },
})

const InputStub = defineComponent({
  props: {
    modelValue: { type: [String, Number, Boolean], default: '' },
    type: { type: String, default: 'text' },
    disabled: Boolean,
  },
  emits: ['update:modelValue', 'input'],
  setup(props, { emit }) {
    return () =>
      h(props.type === 'textarea' ? 'textarea' : 'input', {
        value: props.modelValue ?? '',
        disabled: props.disabled,
        onInput: (e: Event) => {
          const val = (e.target as HTMLInputElement).value
          emit('update:modelValue', val)
          emit('input', val)
        },
      })
  },
})

describe('StepEditor 组件', () => {
  function mountStepEditor(steps = [createDefaultStep('main')]) {
    return mount(StepEditor, {
      props: { modelValue: steps },
      global: {
        stubs: {
          'el-button': ButtonStub,
          'el-input': InputStub,
          'el-select': { template: '<select><slot /></select>' },
          'el-option': true,
          'el-input-number': true,
          'el-checkbox': { template: '<label><slot /></label>' },
          AssertionEditor: {
            props: ['modelValue', 'availableVars'],
            template: '<div class="assertion-stub" :data-vars="(availableVars || []).join(\',\')" />',
          },
        },
      },
    })
  }

  it('按角色区尾插入 Setup / Teardown 并向前传递可用变量提示', async () => {
    const view = mountStepEditor()
    await flushPromises()

    const addSetup = view.findAll('button').find((b) => b.text().includes('+ Setup'))!
    await addSetup.trigger('click')
    await flushPromises()

    const badges = view.findAll('.step-card__badge').map((b) => b.text())
    expect(badges).toEqual(['[SETUP #1]', '[MAIN #2]'])

    const addExt = view.findAll('button').find((b) => b.text().includes('+ 提取变量'))!
    await addExt.trigger('click')
    await flushPromises()

    expect(view.find('.step-card__vars').text()).toContain('{{var_1}}')
    expect(view.findAll('.assertion-stub')[1].attributes('data-vars')).toBe('var_1')
  })

  it('引用未定义变量时展示报错并向父组件发射 validity-change(false)', async () => {
    const badMain = createDefaultStep('main')
    badMain.path = '/orders/{{no_such_var}}'
    const view = mountStepEditor([badMain])
    await flushPromises()

    expect(view.find('.step-editor__error').text()).toContain('no_such_var')
    const emitted = view.emitted('validity-change')!
    expect(emitted[emitted.length - 1][0]).toBe(false)
  })

  it('params 与 body JSON 错误互不覆盖，且 operation_id 清空归一化为 null', async () => {
    const mainStep = createDefaultStep('main')
    mainStep.operation_id = 'op_init'
    const view = mountStepEditor([mainStep])
    await flushPromises()

    const textareas = view.findAll('textarea')
    // params 输入非法 JSON，再向 body 输入合法 JSON，params 错误必须保留
    await textareas[0].setValue('{bad')
    await textareas[1].setValue('{"ok": true}')
    await flushPromises()
    expect(view.find('.step-editor__error').text()).toContain('params')

    // 修正 params 并清空 operation_id，发射值应为 null 而非 ""
    await textareas[0].setValue('')
    const opInput = view.find('input.step-card__opid')
    await opInput.setValue('   ')
    await flushPromises()
    const emittedModels = view.emitted('update:modelValue')!
    const latestSteps = emittedModels[emittedModels.length - 1][0] as { operation_id: string | null }[]
    expect(latestSteps[0].operation_id).toBeNull()
  })
})
