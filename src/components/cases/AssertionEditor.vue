<!-- 本项目编码格式：UTF-8（无 BOM）。 -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Delete, Plus } from '@element-plus/icons-vue'
import {
  ASSERTION_OPS,
  defaultOpForPath,
  editableRowToItem,
  isOpAllowedForPath,
  itemToEditableRow,
  parseAssertionJsonText,
  validateAssertionPath,
  type AssertionValueKind,
  type EditableAssertionRow,
} from '@/utils/assertions'
import type { AssertionItem } from '@/types'

const props = defineProps<{
  modelValue: unknown[] | null | undefined
  availableVars?: string[]
}>()

const TEMPLATE_ASSERTION_OPS = new Set(['eq', 'ne', 'contains'])

const emit = defineEmits<{
  'update:modelValue': [value: AssertionItem[] | null]
  'validity-change': [valid: boolean]
}>()

const mode = ref<'form' | 'json'>('form')
const rows = ref<EditableAssertionRow[]>([])
const jsonText = ref('')
const jsonError = ref('')
const syncingFromProp = ref(false)
let lastEmittedJson: string | null = null

function serializeItems(val: unknown[] | null | undefined): string {
  return JSON.stringify(Array.isArray(val) ? val : [])
}

const PRESETS = ['status_code', 'elapsed_ms', 'header.Content-Type', '$', 'data.id']

const VALUE_KIND_OPTIONS: { label: string; value: AssertionValueKind }[] = [
  { label: '文本', value: 'string' },
  { label: '数字', value: 'number' },
  { label: '布尔', value: 'boolean' },
  { label: 'null', value: 'null' },
  { label: 'JSON', value: 'json' },
]

function syncFromProp(val: unknown[] | null | undefined): void {
  syncingFromProp.value = true
  const list = Array.isArray(val) ? val : []
  rows.value = list.map(itemToEditableRow)
  jsonText.value = list.length ? JSON.stringify(list, null, 2) : ''
  jsonError.value = ''
  emit('validity-change', true)
  syncingFromProp.value = false
}

watch(
  () => props.modelValue,
  (val) => {
    const nextJson = serializeItems(val)
    if (lastEmittedJson !== null && nextJson === lastEmittedJson) return
    lastEmittedJson = nextJson
    syncFromProp(val)
  },
  { immediate: true },
)

const formError = computed(() => {
  for (const row of rows.value) {
    const res = editableRowToItem(row)
    if (!res.ok) return res.error
  }
  return ''
})

function emitFormRows(): void {
  if (syncingFromProp.value) return
  if (rows.value.length === 0) {
    lastEmittedJson = serializeItems(null)
    emit('validity-change', true)
    emit('update:modelValue', null)
    return
  }
  const items: AssertionItem[] = []
  for (const row of rows.value) {
    const res = editableRowToItem(row)
    if (!res.ok) {
      emit('validity-change', false)
      return
    }
    items.push(res.item)
  }
  lastEmittedJson = serializeItems(items)
  emit('validity-change', true)
  emit('update:modelValue', items)
}

function insertVarToken(row: EditableAssertionRow, varName: string): void {
  const wasNull = row.kind === 'null'
  row.kind = 'string'
  const token = `{{${varName}}}`
  row.rawValue = wasNull || !row.rawValue.trim() ? token : `${row.rawValue}${token}`
  emitFormRows()
}

function addRow(path = 'status_code'): void {
  if (path === 'elapsed_ms') {
    rows.value.push({ path, op: 'lt', kind: 'number', rawValue: '500' })
  } else if (path === '$') {
    rows.value.push({ path, op: 'schema', kind: 'json', rawValue: '{"type":"object"}' })
  } else if (path.startsWith('header.')) {
    rows.value.push({ path, op: 'contains', kind: 'string', rawValue: 'application/json' })
  } else if (path === 'status_code') {
    rows.value.push({ path, op: 'eq', kind: 'number', rawValue: '200' })
  } else {
    rows.value.push({ path, op: 'eq', kind: 'string', rawValue: '' })
  }
  emitFormRows()
}

function removeRow(index: number): void {
  rows.value.splice(index, 1)
  emitFormRows()
}

function moveRow(index: number, delta: number): void {
  const target = index + delta
  if (target < 0 || target >= rows.value.length) return
  const next = [...rows.value]
  const [picked] = next.splice(index, 1)
  next.splice(target, 0, picked)
  rows.value = next
  emitFormRows()
}

function onPathInput(row: EditableAssertionRow): void {
  if (!isOpAllowedForPath(row.path, row.op)) {
    row.op = defaultOpForPath(row.path)
    onOpChange(row)
    return
  }
  emitFormRows()
}

function onOpChange(row: EditableAssertionRow): void {
  if (row.op === 'schema') {
    row.kind = 'json'
    let isPlainObj = false
    try {
      const parsed = JSON.parse(row.rawValue)
      isPlainObj = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    } catch {
      isPlainObj = false
    }
    if (!isPlainObj) row.rawValue = '{"type":"object"}'
  } else if (row.op === 'lt' || row.op === 'le' || row.op === 'gt' || row.op === 'ge') {
    row.kind = 'number'
    const trimmed = row.rawValue.trim()
    if (!trimmed || Number.isNaN(Number(trimmed))) row.rawValue = '0'
  } else if (row.op === 'regex') {
    row.kind = 'string'
  }
  emitFormRows()
}

function onKindChange(row: EditableAssertionRow): void {
  if (row.kind === 'null') row.rawValue = 'null'
  else if (row.kind === 'boolean' && row.rawValue !== 'true' && row.rawValue !== 'false') {
    row.rawValue = 'true'
  } else if (row.kind === 'number' && !row.rawValue.trim()) {
    row.rawValue = '0'
  }
  emitFormRows()
}

function onJsonInput(value: string): void {
  jsonText.value = value
  const parsed = parseAssertionJsonText(value)
  if (!parsed.ok) {
    jsonError.value = parsed.error
    emit('validity-change', false)
    return
  }
  jsonError.value = ''
  lastEmittedJson = serializeItems(parsed.items)
  emit('validity-change', true)
  emit('update:modelValue', parsed.items)
}

function switchMode(nextMode: 'form' | 'json'): void {
  if (nextMode === mode.value) return
  if (nextMode === 'json') {
    const items: AssertionItem[] = []
    for (const row of rows.value) {
      const res = editableRowToItem(row)
      if (!res.ok) {
        ElMessage.error(res.error)
        return
      }
      items.push(res.item)
    }
    jsonText.value = items.length ? JSON.stringify(items, null, 2) : ''
    jsonError.value = ''
    emit('validity-change', true)
    mode.value = 'json'
    return
  }

  const parsed = parseAssertionJsonText(jsonText.value)
  if (!parsed.ok) {
    ElMessage.error(parsed.error)
    return
  }
  rows.value = (parsed.items ?? []).map(itemToEditableRow)
  jsonError.value = ''
  emit('validity-change', true)
  mode.value = 'form'
}
</script>

<template>
  <div class="assertion-editor">
    <div class="assertion-editor__bar">
      <div class="assertion-editor__modes">
        <el-button
          size="small"
          :type="mode === 'form' ? 'primary' : 'default'"
          plain
          @click="switchMode('form')"
        >
          表单模式
        </el-button>
        <el-button
          size="small"
          :type="mode === 'json' ? 'primary' : 'default'"
          plain
          @click="switchMode('json')"
        >
          JSON 源码
        </el-button>
      </div>
      <div v-if="mode === 'form'" class="assertion-editor__presets">
        <span class="assertion-editor__hint">快捷路径：</span>
        <button
          v-for="preset in PRESETS"
          :key="preset"
          type="button"
          class="preset-chip mono"
          @click="addRow(preset)"
        >
          + {{ preset }}
        </button>
      </div>
    </div>

    <div v-if="mode === 'form'" class="assertion-editor__rows">
      <div v-if="rows.length === 0" class="assertion-editor__empty">
        暂无字段断言（执行时仍默认校验状态码）。点击下方按钮添加。
      </div>
      <div v-for="(row, index) in rows" :key="index" class="assertion-row">
        <div class="assertion-row__field assertion-row__path">
          <el-input
            v-model="row.path"
            placeholder="status_code / elapsed_ms / $ / header.X / data.id"
            size="small"
            class="mono"
            @input="onPathInput(row)"
          />
          <span v-if="!validateAssertionPath(row.path)" class="assertion-row__err">
            仅支持 status_code / elapsed_ms / $ / header.Name / 点路径
          </span>
        </div>

        <el-select
          v-model="row.op"
          size="small"
          class="assertion-row__op"
          @change="onOpChange(row)"
        >
          <el-option
            v-for="op in ASSERTION_OPS"
            :key="op.value"
            :label="op.label"
            :value="op.value"
            :disabled="!isOpAllowedForPath(row.path, op.value)"
          />
        </el-select>

        <template v-if="row.op !== 'exists'">
          <el-select
            v-model="row.kind"
            size="small"
            class="assertion-row__kind"
            @change="onKindChange(row)"
          >
            <el-option
              v-for="k in VALUE_KIND_OPTIONS"
              :key="k.value"
              :label="k.label"
              :value="k.value"
            />
          </el-select>
          <el-input
            v-model="row.rawValue"
            :disabled="row.kind === 'null'"
            size="small"
            class="assertion-row__val mono"
            placeholder="期望值"
            @input="emitFormRows"
          />
          <div
            v-if="
              availableVars?.length &&
              TEMPLATE_ASSERTION_OPS.has(row.op) &&
              row.path !== 'status_code' &&
              row.path !== 'elapsed_ms'
            "
            class="assertion-row__vars"
          >
            <button
              v-for="vname in availableVars"
              :key="vname"
              type="button"
              class="var-chip mono"
              @click="insertVarToken(row, vname)"
            >
              &#123;&#123;{{ vname }}&#125;&#125;
            </button>
          </div>
        </template>
        <span v-else class="assertion-row__exists">仅校验非空/存在</span>

        <div class="assertion-row__actions">
          <el-button link size="small" :disabled="index === 0" @click="moveRow(index, -1)">
            上移
          </el-button>
          <el-button
            link
            size="small"
            :disabled="index === rows.length - 1"
            @click="moveRow(index, 1)"
          >
            下移
          </el-button>
          <el-button link type="danger" size="small" :icon="Delete" @click="removeRow(index)" />
        </div>
      </div>

      <div class="assertion-editor__foot">
        <el-button size="small" plain :icon="Plus" @click="addRow('data.id')">添加断言</el-button>
        <span v-if="formError" class="assertion-row__err">{{ formError }}</span>
      </div>
    </div>

    <div v-else class="assertion-editor__json">
      <el-input
        :model-value="jsonText"
        type="textarea"
        :rows="5"
        placeholder='[{"path": "status_code", "op": "eq", "value": 200}]'
        class="mono"
        @update:model-value="onJsonInput"
      />
      <div v-if="jsonError" class="assertion-row__err">{{ jsonError }}</div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.assertion-editor {
  width: 100%;
  border: 1px solid var(--tp-line);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--tp-pending-soft);
}

.assertion-editor__bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}

.assertion-editor__modes {
  display: flex;
  gap: 6px;
}

.assertion-editor__presets {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.assertion-editor__hint {
  font-size: 12px;
  color: var(--tp-ink-400);
}

.preset-chip {
  border: 1px solid var(--tp-line);
  background: #fff;
  border-radius: 4px;
  padding: 2px 6px;
  font-size: 11px;
  color: var(--tp-ink-500);
  cursor: pointer;

  &:hover {
    border-color: var(--tp-signal);
    color: var(--tp-signal);
  }
}

.assertion-editor__empty {
  padding: 10px;
  text-align: center;
  font-size: 12px;
  color: var(--tp-ink-400);
}

.assertion-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}

.assertion-row__path {
  flex: 1.4;
  min-width: 150px;
}

.assertion-row__op {
  width: 146px;
}

.assertion-row__kind {
  width: 78px;
}

.assertion-row__val {
  flex: 1;
  min-width: 110px;
}

.assertion-row__exists {
  flex: 1;
  font-size: 12px;
  color: var(--tp-ink-400);
  padding: 4px 8px;
}

.assertion-row__actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.assertion-row__err {
  display: block;
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--tp-failed);
}

.assertion-row__vars {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  width: 100%;
}

.var-chip {
  border: 1px dashed var(--tp-signal);
  background: var(--tp-surface);
  color: var(--tp-signal);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  cursor: pointer;
}

.assertion-editor__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
}
</style>
