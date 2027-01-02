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
    placeholder: { type: String, default: '' },
  },
  emits: ['update:modelValue', 'input'],
  setup(props, { emit }) {
    return () =>
      h(props.type === 'textarea' ? 'textarea' : 'input', {
        value: props.modelValue ?? '',
        disabled: props.disabled,
        placeholder: props.placeholder,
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
          'el-tooltip': { template: '<div><slot /></div>' },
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

  it('params 与 body JSON 错误互不覆盖，非首主步 operation_id 清空归一化为 null 且首主步清空触发必填校验', async () => {
    const setupStep = createDefaultStep('setup')
    setupStep.operation_id = 'setup_init'
    const mainStep = createDefaultStep('main')
    mainStep.operation_id = 'op_init'
    const view = mountStepEditor([setupStep, mainStep])
    await flushPromises()

    const textareas = view.findAll('textarea')
    // params 输入非法 JSON，再向 body 输入合法 JSON，params 错误必须保留
    await textareas[0].setValue('{bad')
    await textareas[1].setValue('{"ok": true}')
    await flushPromises()
    expect(view.find('.step-editor__error').text()).toContain('params')

    // 修正 params 并清空 setup 步骤 operation_id，发射值应为 null 而非 ""
    await textareas[0].setValue('')
    const opInputs = view.findAll('input.step-card__opid')
    await opInputs[0].setValue('   ')
    await flushPromises()
    const emittedModels = view.emitted('update:modelValue')!
    const latestSteps = emittedModels[emittedModels.length - 1][0] as { operation_id: string | null }[]
    expect(latestSteps[0].operation_id).toBeNull()

    // 清空首个 main 步骤 operation_id 时，应触发首主步必填校验并拒绝发射合法态
    await opInputs[1].setValue('   ')
    await flushPromises()
    expect(view.find('.step-editor__error').text()).toContain('operation_id')
    expect(view.emitted('validity-change')!.at(-1)![0]).toBe(false)
  })

  it('首个 main 步骤提示 operation_id 必填，其余 setup/后续 main 提示可选', async () => {
    const setupStep = createDefaultStep('setup')
    const main1 = createDefaultStep('main')
    main1.operation_id = 'main_op'
    const main2 = createDefaultStep('main')
    const view = mountStepEditor([setupStep, main1, main2])
    await flushPromises()

    const opInputs = view.findAll('input.step-card__opid')
    expect(opInputs).toHaveLength(3)
    expect(opInputs[0].attributes('placeholder')).toBe('operation_id（可选）')
    expect(opInputs[1].attributes('placeholder')).toBe('operation_id（首主步必填）')
    expect(opInputs[2].attributes('placeholder')).toBe('operation_id（可选）')
  })

  it('extract.default 非字符串值安全序列化回显与反序列化，空串归一化为 null', async () => {
    const mainStep = createDefaultStep('main')
    mainStep.operation_id = 'main_op'
    mainStep.extract = [
      {
        name: 'cfg',
        source: 'body',
        path: 'data.cfg',
        required: false,
        default: { count: 2 },
      },
    ]
    const view = mountStepEditor([mainStep])
    await flushPromises()

    const extractInputs = view.findAll('.extract-row input')
    const defaultInput = extractInputs[extractInputs.length - 1]
    // 不应渲染成 [object Object]
    expect((defaultInput.element as HTMLInputElement).value).toBe('{"count":2}')

    await defaultInput.setValue('42')
    await flushPromises()
    let latest = view.emitted('update:modelValue')!.at(-1)![0] as { extract: { default: unknown }[] }[]
    expect(latest[0].extract[0].default).toBe(42)

    await defaultInput.setValue('{"ok":true}')
    await flushPromises()
    latest = view.emitted('update:modelValue')!.at(-1)![0] as { extract: { default: unknown }[] }[]
    expect(latest[0].extract[0].default).toEqual({ ok: true })

    await defaultInput.setValue('   ')
    await flushPromises()
    latest = view.emitted('update:modelValue')!.at(-1)![0] as { extract: { default: unknown }[] }[]
    expect(latest[0].extract[0].default).toBeNull()
  })

  it('headers JSON 校验条目值必须为字符串且总数不超过 10 条', async () => {
    const mainStep = createDefaultStep('main')
    mainStep.operation_id = 'main_op'
    const view = mountStepEditor([mainStep])
    await flushPromises()

    const headersTextarea = view.findAll('textarea')[2]
    await headersTextarea.setValue('{"X-Count": 123}')
    await flushPromises()
    expect(view.find('.step-editor__error').text()).toContain('字符串')
    expect(view.emitted('validity-change')!.at(-1)![0]).toBe(false)

    const elevenHeaders = Object.fromEntries(
      Array.from({ length: 11 }, (_, i) => [`X-H-${i + 1}`, 'v']),
    )
    await headersTextarea.setValue(JSON.stringify(elevenHeaders))
    await flushPromises()
    expect(view.find('.step-editor__error').text()).toContain('10')
    expect(view.emitted('validity-change')!.at(-1)![0]).toBe(false)

    await headersTextarea.setValue('{"X-Trace": "ok"}')
    await flushPromises()
    expect(view.find('.step-editor__error').exists()).toBe(false)
    expect(view.emitted('validity-change')!.at(-1)![0]).toBe(true)
  })

  it('支持步骤上下移动、删除、角色切换自动移位与提取变量切换/删除', async () => {
    const s1 = createDefaultStep('setup')
    s1.name = '前置1'
    s1.extract = [{ name: 'v1', source: 'body', path: 'data.id', required: false, default: 'abc' }]
    const m1 = createDefaultStep('main')
    m1.name = '主1'
    m1.operation_id = 'op1'
    const m2 = createDefaultStep('main')
    m2.name = '主2'
    const t1 = createDefaultStep('teardown')
    t1.name = '清理1'

    const view = mountStepEditor([s1, m1, m2, t1])
    await flushPromises()

    const vm = view.vm as unknown as {
      moveStep: (idx: number, delta: -1 | 1) => void
      removeStep: (idx: number) => void
      onRoleChange: (idx: number) => void
      removeExtract: (stepIdx: number, extIdx: number) => void
      onExtractSourceChange: (ext: { source: string; path: string | null }) => void
      onExtractRequiredChange: (ext: { required: boolean; default: unknown }) => void
      localSteps: { name: string; role: string; extract?: { source: string; path: string | null; required: boolean; default: unknown }[] }[]
    }

    // 主1 与 主2 同区交换顺序
    vm.moveStep(1, 1)
    await flushPromises()
    expect(vm.localSteps[1].name).toBe('主2')
    expect(vm.localSteps[2].name).toBe('主1')

    // 提取项切换 source 到 status_code 清空 path，切 required=true 清空 default，再删除提取项
    const ext = vm.localSteps[0].extract![0]
    ext.source = 'status_code'
    vm.onExtractSourceChange(ext)
    expect(ext.path).toBeNull()
    ext.required = true
    vm.onExtractRequiredChange(ext)
    expect(ext.default).toBeNull()
    vm.removeExtract(0, 0)
    expect(vm.localSteps[0].extract).toBeNull()

    // 角色切换：将主2 切为 teardown 自动移位到 teardown 区
    vm.localSteps[1].role = 'teardown'
    vm.onRoleChange(1)
    await flushPromises()
    expect(vm.localSteps.map((s) => s.role)).toEqual(['setup', 'main', 'teardown', 'teardown'])

    // 删除多余的清理步骤
    vm.removeStep(3)
    await flushPromises()
    expect(vm.localSteps).toHaveLength(3)
  })
})
