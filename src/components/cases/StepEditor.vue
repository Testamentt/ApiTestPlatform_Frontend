<!-- 本项目编码格式：UTF-8（无 BOM）。 -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Delete, Plus } from '@element-plus/icons-vue'
import AssertionEditor from '@/components/cases/AssertionEditor.vue'
import {
  availableVarsBeforeStep,
  canMoveStep,
  createDefaultStep,
  insertIndexForRole,
  validateStepsClient,
} from '@/utils/steps'
import type { AssertionItem, CaseStep, CaseTypeValue, ExtractItem, HttpMethod, StepRole } from '@/types'

const props = defineProps<{
  modelValue: CaseStep[] | null | undefined
}>()

const emit = defineEmits<{
  'update:modelValue': [value: CaseStep[]]
  'validity-change': [valid: boolean]
}>()

const ROLE_OPTIONS: { label: string; value: StepRole }[] = [
  { label: '前置 (setup)', value: 'setup' },
  { label: '主步骤 (main)', value: 'main' },
  { label: '清理 (teardown)', value: 'teardown' },
]

const METHOD_OPTIONS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const CASE_TYPE_OPTIONS: { label: string; value: CaseTypeValue }[] = [
  { label: '正向', value: 'positive' },
  { label: '未鉴权', value: 'anonymous' },
  { label: '无效令牌', value: 'invalid_token' },
  { label: '资源不存在', value: 'missing_resource' },
]

interface StepJsonCache {
  uid: number
  paramsText: string
  bodyText: string
  headersText: string
  paramsError: string
  bodyError: string
  headersError: string
  assertionValid: boolean
}

let nextStepUid = 1
const localSteps = ref<CaseStep[]>([])
const stepCaches = ref<StepJsonCache[]>([])
const syncingFromProp = ref(false)
let lastEmittedJson: string | null = null

function buildCache(step: CaseStep): StepJsonCache {
  return {
    uid: nextStepUid++,
    paramsText: step.params ? JSON.stringify(step.params, null, 2) : '',
    bodyText: step.body ? JSON.stringify(step.body, null, 2) : '',
    headersText: step.headers ? JSON.stringify(step.headers, null, 2) : '',
    paramsError: '',
    bodyError: '',
    headersError: '',
    assertionValid: true,
  }
}

const stepError = computed(() => {
  for (let i = 0; i < stepCaches.value.length; i += 1) {
    const c = stepCaches.value[i]
    const jsonErr = c?.paramsError || c?.bodyError || c?.headersError
    if (jsonErr) return `第 ${i + 1} 步 JSON 格式错误: ${jsonErr}`
    if (c && !c.assertionValid) return `第 ${i + 1} 步断言格式存在错误`
  }
  return validateStepsClient(localSteps.value) || ''
})

const firstMainIndex = computed(() => localSteps.value.findIndex((s) => s.role === 'main'))

function emitState(shouldEmitModel = true): void {
  const valid = !stepError.value
  emit('validity-change', valid)
  if (shouldEmitModel && valid && !syncingFromProp.value) {
    const snapshot = JSON.stringify(localSteps.value)
    lastEmittedJson = snapshot
    emit('update:modelValue', JSON.parse(snapshot) as CaseStep[])
  }
}

watch(
  () => props.modelValue,
  (val) => {
    const incomingJson = Array.isArray(val) && val.length > 0 ? JSON.stringify(val) : null
    if (incomingJson !== null && incomingJson === lastEmittedJson) return
    syncingFromProp.value = true
    const cloned =
      incomingJson !== null
        ? (JSON.parse(incomingJson) as CaseStep[])
        : [createDefaultStep('main')]
    lastEmittedJson = JSON.stringify(cloned)
    localSteps.value = cloned
    stepCaches.value = cloned.map(buildCache)
    emitState(false)
    syncingFromProp.value = false
  },
  { immediate: true },
)

function addStep(role: StepRole): void {
  if (localSteps.value.length >= 10) return
  const idx = insertIndexForRole(localSteps.value, role)
  const fresh = createDefaultStep(role)
  localSteps.value.splice(idx, 0, fresh)
  stepCaches.value.splice(idx, 0, buildCache(fresh))
  emitState(true)
}

function removeStep(idx: number): void {
  if (localSteps.value.length <= 1) return
  localSteps.value.splice(idx, 1)
  stepCaches.value.splice(idx, 1)
  emitState(true)
}

function moveStep(idx: number, delta: -1 | 1): void {
  if (!canMoveStep(localSteps.value, idx, delta)) return
  const target = idx + delta
  const nextSteps = [...localSteps.value]
  const nextCaches = [...stepCaches.value]
  const [sPicked] = nextSteps.splice(idx, 1)
  const [cPicked] = nextCaches.splice(idx, 1)
  nextSteps.splice(target, 0, sPicked)
  nextCaches.splice(target, 0, cPicked)
  localSteps.value = nextSteps
  stepCaches.value = nextCaches
  emitState(true)
}

function onRoleChange(idx: number): void {
  const step = localSteps.value[idx]
  if (step.role !== 'teardown') {
    step.continue_on_failure = false
  }
  // 变更角色后自动按 setup -> main -> teardown 阶段重排，避免用户修改角色后陷入无法上移/下移的顺序死锁
  const nextSteps = [...localSteps.value]
  const nextCaches = [...stepCaches.value]
  const [movedStep] = nextSteps.splice(idx, 1)
  const [movedCache] = nextCaches.splice(idx, 1)
  const targetIdx = insertIndexForRole(nextSteps, movedStep.role)
  nextSteps.splice(targetIdx, 0, movedStep)
  nextCaches.splice(targetIdx, 0, movedCache)
  localSteps.value = nextSteps
  stepCaches.value = nextCaches
  emitState(true)
}

function onOperationIdInput(idx: number, raw: string): void {
  const trimmed = raw.trim()
  localSteps.value[idx].operation_id = trimmed ? trimmed : null
  emitState(true)
}

function syncJsonField(
  idx: number,
  field: 'params' | 'body' | 'headers',
  cacheKey: 'paramsText' | 'bodyText' | 'headersText',
  raw: string,
): void {
  const cache = stepCaches.value[idx]
  const errKey: 'paramsError' | 'bodyError' | 'headersError' =
    field === 'params' ? 'paramsError' : field === 'body' ? 'bodyError' : 'headersError'
  cache[cacheKey] = raw
  const trimmed = raw.trim()
  if (!trimmed) {
    localSteps.value[idx][field] = null
    cache[errKey] = ''
    emitState(true)
    return
  }
  try {
    const parsed = JSON.parse(trimmed)
    if (field === 'body') {
      if (typeof parsed !== 'object' || parsed === null) {
        cache[errKey] = 'body 必须是 JSON 对象或数组'
        emitState(false)
        return
      }
      localSteps.value[idx].body = parsed as Record<string, unknown> | unknown[]
    } else {
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        cache[errKey] = `${field} 必须是 JSON 对象`
        emitState(false)
        return
      }
      if (field === 'params') {
        localSteps.value[idx].params = parsed as Record<string, unknown>
      } else {
        const entries = Object.entries(parsed as Record<string, unknown>)
        if (entries.length > 10) {
          cache[errKey] = 'headers 最多支持 10 个请求头'
          emitState(false)
          return
        }
        const invalidEntry = entries.find(([k, v]) => !k.trim() || typeof v !== 'string')
        if (invalidEntry) {
          cache[errKey] = 'headers 的键必须非空且值必须全部为字符串'
          emitState(false)
          return
        }
        localSteps.value[idx].headers = parsed as Record<string, string>
      }
    }
    cache[errKey] = ''
    emitState(true)
  } catch {
    cache[errKey] = `${field} 不是合法的 JSON`
    emitState(false)
  }
}

function addExtract(idx: number): void {
  const list = localSteps.value[idx].extract ?? []
  if (list.length >= 20) return
  list.push({ name: `var_${list.length + 1}`, source: 'body', path: 'data.id', required: true, default: null })
  localSteps.value[idx].extract = list
  emitState(true)
}

function removeExtract(stepIdx: number, extIdx: number): void {
  const list = localSteps.value[stepIdx].extract ?? []
  list.splice(extIdx, 1)
  localSteps.value[stepIdx].extract = list.length ? list : null
  emitState(true)
}

function onExtractSourceChange(ext: ExtractItem): void {
  if (ext.source === 'status_code') ext.path = null
  else if (!ext.path) ext.path = ext.source === 'header' ? 'X-Request-Id' : 'data.id'
  emitState(true)
}

function onExtractRequiredChange(ext: ExtractItem): void {
  if (ext.required) ext.default = null
  emitState(true)
}

function formatExtractDefault(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

function parseExtractDefault(raw: string): unknown {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    return raw
  }
}

function onExtractDefaultInput(ext: ExtractItem, raw: string): void {
  ext.default = parseExtractDefault(raw)
  emitState(true)
}

function updateStepAssertions(idx: number, items: AssertionItem[] | null): void {
  localSteps.value[idx].assertions = items
  emitState(true)
}

function updateStepAssertionValid(idx: number, valid: boolean): void {
  if (stepCaches.value[idx]) {
    stepCaches.value[idx].assertionValid = valid
  }
  emitState(true)
}
</script>

<template>
  <div class="step-editor">
    <div class="step-editor__bar">
      <div class="step-editor__adds">
        <el-button size="small" :disabled="localSteps.length >= 10" :icon="Plus" @click="addStep('setup')">
          + Setup
        </el-button>
        <el-button size="small" type="primary" plain :disabled="localSteps.length >= 10" :icon="Plus" @click="addStep('main')">
          + Main
        </el-button>
        <el-button size="small" :disabled="localSteps.length >= 10" :icon="Plus" @click="addStep('teardown')">
          + Teardown
        </el-button>
      </div>
      <span class="step-editor__count">步骤数: {{ localSteps.length }} / 10</span>
    </div>

    <div v-if="stepError" class="step-editor__error">{{ stepError }}</div>

    <div v-for="(step, idx) in localSteps" :key="stepCaches[idx]?.uid ?? idx" class="step-card">
      <div class="step-card__head">
        <span class="step-card__badge mono">[{{ step.role.toUpperCase() }} #{{ idx + 1 }}]</span>
        <el-input
          v-model="step.name"
          size="small"
          placeholder="步骤名称"
          class="step-card__name"
          @input="emitState(true)"
        />
        <el-select v-model="step.role" size="small" class="step-card__role" @change="onRoleChange(idx)">
          <el-option v-for="r in ROLE_OPTIONS" :key="r.value" :label="r.label" :value="r.value" />
        </el-select>
        <el-button link size="small" :disabled="!canMoveStep(localSteps, idx, -1)" @click="moveStep(idx, -1)">
          上移
        </el-button>
        <el-button link size="small" :disabled="!canMoveStep(localSteps, idx, 1)" @click="moveStep(idx, 1)">
          下移
        </el-button>
        <el-button link type="danger" size="small" :icon="Delete" :disabled="localSteps.length <= 1" @click="removeStep(idx)" />
      </div>

      <div class="step-card__vars" v-if="availableVarsBeforeStep(localSteps, idx).length">
        <span class="step-card__vars-label">前置可用变量:</span>
        <code v-for="v in availableVarsBeforeStep(localSteps, idx)" :key="v" class="mono step-var-tag">
          &#123;&#123;{{ v }}&#125;&#125;
        </code>
      </div>

      <div class="step-card__req">
        <el-select v-model="step.method" size="small" class="step-card__method" @change="emitState(true)">
          <el-option v-for="m in METHOD_OPTIONS" :key="m" :label="m" :value="m" />
        </el-select>
        <el-input
          v-model="step.path"
          size="small"
          class="step-card__path mono"
          placeholder="/orders/{{order_id}}（禁止 ?/#）"
          @input="emitState(true)"
        />
        <el-input
          :model-value="step.operation_id ?? ''"
          size="small"
          class="step-card__opid mono"
          :placeholder="idx === firstMainIndex ? 'operation_id（首主步必填）' : 'operation_id（可选）'"
          @update:model-value="(v: string) => onOperationIdInput(idx, v)"
        />
        <el-input-number
          v-model="step.expected_status"
          size="small"
          :min="100"
          :max="599"
          @change="emitState(true)"
        />
        <el-select v-model="step.case_type" size="small" class="step-card__ctype" @change="emitState(true)">
          <el-option v-for="ct in CASE_TYPE_OPTIONS" :key="ct.value" :label="ct.label" :value="ct.value" />
        </el-select>
      </div>

      <div class="step-card__json-grid">
        <div>
          <div class="step-card__sublabel">params JSON（可选，支持 &#123;&#123;var&#125;&#125;）</div>
          <el-input
            :model-value="stepCaches[idx]?.paramsText || ''"
            type="textarea"
            :rows="2"
            size="small"
            class="mono"
            placeholder='{"id": "{{order_id}}"}'
            @update:model-value="(v: string) => syncJsonField(idx, 'params', 'paramsText', v)"
          />
        </div>
        <div>
          <div class="step-card__sublabel">body JSON（对象或数组，支持 &#123;&#123;var&#125;&#125;）</div>
          <el-input
            :model-value="stepCaches[idx]?.bodyText || ''"
            type="textarea"
            :rows="2"
            size="small"
            class="mono"
            placeholder='{"order_id": "{{order_id}}"}'
            @update:model-value="(v: string) => syncJsonField(idx, 'body', 'bodyText', v)"
          />
        </div>
        <div>
          <div class="step-card__sublabel">headers JSON（敏感头仅填 &lt;TOKEN&gt; 或 &#123;&#123;var&#125;&#125;）</div>
          <el-input
            :model-value="stepCaches[idx]?.headersText || ''"
            type="textarea"
            :rows="2"
            size="small"
            class="mono"
            placeholder='{"Authorization": "Bearer {{user_token}}"}'
            @update:model-value="(v: string) => syncJsonField(idx, 'headers', 'headersText', v)"
          />
        </div>
      </div>

      <div class="step-card__extract">
        <div class="step-card__subhead">
          <span class="step-card__sublabel">变量提取（写入上下文供后续步骤引用）</span>
          <el-button link type="primary" size="small" :icon="Plus" @click="addExtract(idx)">+ 提取变量</el-button>
        </div>
        <div v-for="(ext, eIdx) in step.extract || []" :key="eIdx" class="extract-row">
          <el-input v-model="ext.name" size="small" class="mono" placeholder="变量名 order_id" @input="emitState(true)" />
          <el-select v-model="ext.source" size="small" @change="onExtractSourceChange(ext)">
            <el-option label="body" value="body" />
            <el-option label="header" value="header" />
            <el-option label="status_code" value="status_code" />
          </el-select>
          <el-input
            v-model="ext.path"
            :disabled="ext.source === 'status_code'"
            size="small"
            class="mono"
            placeholder="data.id / items.0.id"
            @input="emitState(true)"
          />
          <el-checkbox v-model="ext.required" size="small" @change="onExtractRequiredChange(ext)">必选</el-checkbox>
          <el-tooltip
            content='按 JSON 字面量解析（如 123 → 数字、true → 布尔）；纯文本数字请加双引号如 "123"'
            placement="top"
          >
            <el-input
              :model-value="formatExtractDefault(ext.default)"
              :disabled="ext.required !== false"
              size="small"
              class="mono"
              placeholder='默认值（JSON 字面量；字符串数字请加引号如 "123"）'
              @update:model-value="(v: string) => onExtractDefaultInput(ext, v)"
            />
          </el-tooltip>
          <el-button link type="danger" size="small" :icon="Delete" @click="removeExtract(idx, eIdx)" />
        </div>
      </div>

      <div class="step-card__asserts">
        <div class="step-card__sublabel">步骤断言</div>
        <AssertionEditor
          :model-value="step.assertions ?? null"
          :available-vars="availableVarsBeforeStep(localSteps, idx)"
          @update:model-value="(v) => updateStepAssertions(idx, v)"
          @validity-change="(v) => updateStepAssertionValid(idx, v)"
        />
      </div>

      <div v-if="step.role === 'teardown'" class="step-card__tdopt">
        <el-checkbox v-model="step.continue_on_failure" @change="emitState(true)">
          清理失败时继续（不阻断用例通过，仍写入诊断告警）
        </el-checkbox>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.step-editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}

.step-editor__bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.step-editor__adds {
  display: flex;
  gap: 6px;
}

.step-editor__count {
  font-size: 12px;
  color: var(--tp-ink-500);
}

.step-editor__error {
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--tp-failed-soft);
  color: var(--tp-failed);
  font-size: 12px;
}

.step-card {
  border: 1px solid var(--tp-line);
  border-radius: 8px;
  padding: 12px;
  background: var(--tp-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.step-card__head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.step-card__badge {
  font-size: 12px;
  font-weight: 600;
  color: var(--tp-signal);
}

.step-card__name {
  flex: 1;
  min-width: 160px;
}

.step-card__role {
  width: 140px;
}

.step-card__vars {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
}

.step-card__vars-label {
  color: var(--tp-ink-500);
}

.step-var-tag {
  background: var(--tp-pending-soft);
  color: var(--tp-signal);
  padding: 1px 6px;
  border-radius: 4px;
}

.step-card__req {
  display: grid;
  grid-template-columns: 96px minmax(160px, 1.4fr) minmax(130px, 1fr) 105px 110px;
  gap: 8px;
  align-items: center;
}

.step-card__json-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.step-card__sublabel {
  font-size: 12px;
  color: var(--tp-ink-500);
  margin-bottom: 4px;
}

.step-card__subhead {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.extract-row {
  display: grid;
  grid-template-columns: 120px 105px 1fr 64px 120px 30px;
  gap: 6px;
  align-items: center;
  margin-top: 6px;
}
</style>
