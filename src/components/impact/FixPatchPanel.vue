<!-- 本项目编码格式：UTF-8（无 BOM）。 -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { MagicStick } from '@element-plus/icons-vue'
import { applyFixPatches, generateFixPatches } from '@/api/impact'
import type {
  AffectedCase,
  FixPatchApplyMode,
  FixPatchApplyResult,
  FixPatchFields,
  FixPatchGenerateResult,
  FixPatchItem,
  FixPatchSkippedItem,
  ImpactDetail,
} from '@/types'

const props = defineProps<{
  detail: ImpactDetail
}>()

const emit = defineEmits<{
  updated: []
}>()

const router = useRouter()

const MAX_SELECT = 10
const DIFF_FIELDS: (keyof FixPatchFields)[] = [
  'method',
  'path',
  'params',
  'body',
  'expected_status',
  'assertions',
  'headers',
]

const selectedCandidateIds = ref<number[]>([])
const forceRegenerate = ref(false)
const includeRegressionContext = ref(true)
const generating = ref(false)
const lastGenResult = ref<FixPatchGenerateResult | null>(null)

const expandedPatchIds = ref<number[]>([])
const selectedApplyIds = ref<number[]>([])
const applyMode = ref<FixPatchApplyMode>('update_to_draft')
const applying = ref(false)
const lastApplyResult = ref<FixPatchApplyResult | null>(null)

let unmounted = false
let generateSeq = 0
let applySeq = 0

onBeforeUnmount(() => {
  unmounted = true
})

watch(
  () => props.detail.analysis_id,
  () => {
    // why：切换分析记录时递增序号，丢弃前一条记录仍在途的生成/应用响应
    generateSeq += 1
    applySeq += 1
    generating.value = false
    applying.value = false
    selectedCandidateIds.value = []
    expandedPatchIds.value = []
    selectedApplyIds.value = []
    lastGenResult.value = null
    lastApplyResult.value = null
  },
)

const patches = computed<FixPatchItem[]>(() => props.detail.ai_fix_patches?.patches ?? [])

watch(
  () => props.detail,
  (detail) => {
    const eligibleSet = new Set(
      detail.affected_cases
        .filter((c) => !c.is_multistep && c.status !== 'archived')
        .map((c) => c.case_id),
    )
    selectedCandidateIds.value = selectedCandidateIds.value.filter((id) => eligibleSet.has(id))

    const applicableSet = new Set(
      (detail.ai_fix_patches?.patches ?? []).filter(canApplyPatch).map((p) => p.case_id),
    )
    selectedApplyIds.value = selectedApplyIds.value.filter((id) => applicableSet.has(id))
  },
)

const eligibleCandidates = computed<AffectedCase[]>(() =>
  props.detail.affected_cases.filter((c) => !c.is_multistep && c.status !== 'archived'),
)

function isCandidateDisabled(c: AffectedCase): boolean {
  if (c.is_multistep || c.status === 'archived') return true
  if (
    !selectedCandidateIds.value.includes(c.case_id) &&
    selectedCandidateIds.value.length >= MAX_SELECT
  ) {
    return true
  }
  return false
}

function toggleCandidate(caseId: number, checked: boolean): void {
  if (checked) {
    if (selectedCandidateIds.value.includes(caseId)) return
    if (selectedCandidateIds.value.length >= MAX_SELECT) {
      ElMessage.warning(`单次最多选择 ${MAX_SELECT} 条用例生成补丁`)
      return
    }
    selectedCandidateIds.value = [...selectedCandidateIds.value, caseId]
  } else {
    selectedCandidateIds.value = selectedCandidateIds.value.filter((id) => id !== caseId)
  }
}

function selectFailedCandidates(): void {
  const failed = eligibleCandidates.value.filter((c) => c.failed_in_last_regression)
  if (failed.length === 0) {
    ElMessage.info('暂无可选择的回归失败用例')
    return
  }
  if (failed.length > MAX_SELECT) {
    ElMessage.info(`回归失败用例超过 ${MAX_SELECT} 条，已自动截取前 ${MAX_SELECT} 条`)
  }
  selectedCandidateIds.value = failed.slice(0, MAX_SELECT).map((c) => c.case_id)
}

async function onGenerate(overrideCaseIds?: number[], forceOverride?: boolean): Promise<void> {
  if (generating.value) return
  const targetAnalysisId = props.detail.analysis_id
  const seq = ++generateSeq
  lastApplyResult.value = null
  generating.value = true
  try {
    const useIds = overrideCaseIds ?? selectedCandidateIds.value
    const res = await generateFixPatches(targetAnalysisId, {
      case_ids: useIds.length > 0 ? useIds.slice(0, MAX_SELECT) : null,
      include_regression_context: includeRegressionContext.value,
      force_regenerate: forceOverride ?? forceRegenerate.value,
    })
    if (unmounted || seq !== generateSeq || props.detail.analysis_id !== targetAnalysisId) return
    lastGenResult.value = res
    if (res.timed_out) {
      ElMessage.warning(
        `同步时间预算已到，已完成 ${res.patches.length} 条补丁保存，跳过 ${res.skipped.length} 条`,
      )
    } else if (res.patches.length > 0) {
      ElMessage.success(`已生成 ${res.patches.length} 条自愈补丁，请核对后应用`)
    } else {
      ElMessage.warning('本次未生成新补丁，请查看跳过原因明细')
    }
    emit('updated')
  } catch {
    // why：全局拦截器已统一提示错误
  } finally {
    if (!unmounted && seq === generateSeq) {
      generating.value = false
    }
  }
}

function isExpanded(caseId: number): boolean {
  return expandedPatchIds.value.includes(caseId)
}

function toggleExpand(caseId: number): void {
  if (isExpanded(caseId)) {
    expandedPatchIds.value = expandedPatchIds.value.filter((id) => id !== caseId)
  } else {
    expandedPatchIds.value = [...expandedPatchIds.value, caseId]
  }
}

function canApplyPatch(patch: FixPatchItem): boolean {
  return (
    !patch.compacted &&
    patch.validation_status !== 'rejected' &&
    patch.patched_fields !== null &&
    patch.applied_at === null
  )
}

function isApplyDisabled(patch: FixPatchItem): boolean {
  if (!canApplyPatch(patch)) return true
  if (
    !selectedApplyIds.value.includes(patch.case_id) &&
    selectedApplyIds.value.length >= MAX_SELECT
  ) {
    return true
  }
  return false
}

function toggleApplyPatch(caseId: number, checked: boolean): void {
  if (checked) {
    if (selectedApplyIds.value.includes(caseId)) return
    if (selectedApplyIds.value.length >= MAX_SELECT) {
      ElMessage.warning(`单次最多应用 ${MAX_SELECT} 条自愈补丁`)
      return
    }
    selectedApplyIds.value = [...selectedApplyIds.value, caseId]
  } else {
    selectedApplyIds.value = selectedApplyIds.value.filter((id) => id !== caseId)
  }
}

function sortJsonKeys(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sortJsonKeys)
  if (val !== null && typeof val === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      out[k] = sortJsonKeys((val as Record<string, unknown>)[k])
    }
    return out
  }
  return val
}

function formatSortedJson(val: unknown): string {
  if (val === undefined) return 'undefined'
  if (val === null) return 'null'
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val)
  }
  return JSON.stringify(sortJsonKeys(val), null, 2)
}

function statusTagType(status: FixPatchItem['validation_status']): 'success' | 'warning' | 'danger' {
  if (status === 'valid') return 'success'
  if (status === 'warning') return 'warning'
  return 'danger'
}

async function onApplySelected(): Promise<void> {
  if (applying.value) return
  if (selectedApplyIds.value.length === 0) {
    ElMessage.warning('请先勾选待应用且校验通过的补丁')
    return
  }
  const targetAnalysisId = props.detail.analysis_id
  const caseIdsSnapshot = [...selectedApplyIds.value]
  const modeSnapshot = applyMode.value
  try {
    await ElMessageBox.confirm(
      `将对 ${caseIdsSnapshot.length} 条补丁执行「${modeSnapshot === 'update_to_draft' ? '更新原用例为草稿' : '另存为新草稿'}」，应用后恒落为 draft 需人工 confirm 审核，确认继续？`,
      '应用自愈补丁确认',
      { type: 'warning', confirmButtonText: '确认应用', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  if (unmounted || props.detail.analysis_id !== targetAnalysisId) return
  const seq = ++applySeq
  applying.value = true
  try {
    const res = await applyFixPatches(targetAnalysisId, {
      case_ids: caseIdsSnapshot,
      mode: modeSnapshot,
    })
    if (unmounted || seq !== applySeq || props.detail.analysis_id !== targetAnalysisId) return
    lastApplyResult.value = res
    selectedApplyIds.value = []
    if (res.skipped.length === 0) {
      ElMessage.success(`已应用 ${res.applied.length} 条补丁（全部落为 draft 待审核）`)
    } else {
      ElMessage.warning(`应用完成：成功 ${res.applied.length} 条，跳过 ${res.skipped.length} 条`)
    }
    emit('updated')
  } catch {
    // why：全局拦截器已提示
  } finally {
    if (!unmounted && seq === applySeq) {
      applying.value = false
    }
  }
}

const driftSkippedIds = computed<number[]>(() => {
  const skipped: FixPatchSkippedItem[] = lastApplyResult.value?.skipped ?? []
  return skipped.filter((s) => s.reason.includes('已被修改')).map((s) => s.case_id)
})

async function onRegenerateDriftSkipped(): Promise<void> {
  if (driftSkippedIds.value.length === 0) return
  await onGenerate(driftSkippedIds.value.slice(0, MAX_SELECT), true)
}

function goDraftCases(): void {
  void router.push({ path: '/cases', query: { status: 'draft' } })
}
</script>

<template>
  <section class="detail-block fix-patch-panel" data-testid="fix-patch-panel">
    <div class="detail-block__head">
      <div>
        <h4 class="detail-block__title">AI 自愈补丁（结构化修复 · 恒落 draft 需人审）</h4>
        <p class="fix-patch-hint">
          单次串行同步预算 60s（不勾选用例时默认自动处理前 5 条，最多选择 10 条单步用例）
        </p>
      </div>
      <div class="fix-patch-toolbar">
        <el-checkbox v-model="includeRegressionContext" size="small">附带最近回归失败日志</el-checkbox>
        <el-checkbox v-model="forceRegenerate" size="small">覆盖已应用补丁</el-checkbox>
        <el-button size="small" @click="selectFailedCandidates">仅选回归失败</el-button>
        <el-button
          size="small"
          type="primary"
          :icon="MagicStick"
          :loading="generating"
          @click="onGenerate()"
        >
          生成 AI 自愈补丁
        </el-button>
      </div>
    </div>

    <!-- 候选勾选表 -->
    <div v-if="detail.affected_cases.length" class="candidate-list">
      <div
        v-for="c in detail.affected_cases"
        :key="c.case_id"
        class="candidate-item"
        :class="{ 'is-disabled': c.is_multistep || c.status === 'archived' }"
      >
        <el-checkbox
          :model-value="selectedCandidateIds.includes(c.case_id)"
          :disabled="isCandidateDisabled(c)"
          @change="(val: boolean) => toggleCandidate(c.case_id, val)"
        >
          <span class="mono num">#{{ c.case_id }}</span>
          <span>{{ c.name }}</span>
          <span class="mono candidate-route">{{ c.method }} {{ c.path }}</span>
        </el-checkbox>
        <div class="candidate-tags">
          <el-tag v-if="c.failed_in_last_regression" size="small" type="danger">回归失败</el-tag>
          <el-tag v-if="c.is_multistep" size="small" type="info">多步暂不支持</el-tag>
          <el-tag v-else-if="c.status === 'archived'" size="small" type="info">已归档</el-tag>
        </div>
      </div>
    </div>

    <!-- 生成预算超时提示 -->
    <div v-if="lastGenResult?.timed_out" class="notice notice--warn">
      <span>
        同步生成时间预算（60s）已耗尽：已保存 {{ lastGenResult.patches.length }} 条补丁，跳过
        {{ lastGenResult.skipped.length }} 条未处理用例，可分批继续生成。
      </span>
    </div>

    <!-- 生成阶段跳过明细 -->
    <div v-if="lastGenResult?.skipped.length" class="notice notice--info">
      <div>
        <strong>本次生成跳过 {{ lastGenResult.skipped.length }} 条：</strong>
        <span v-for="(sk, idx) in lastGenResult.skipped" :key="sk.case_id">
          #{{ sk.case_id }}（{{ sk.reason }}）<template v-if="idx < lastGenResult.skipped.length - 1">；</template>
        </span>
      </div>
    </div>

    <!-- 补丁列表与按需双栏 Diff -->
    <div v-if="patches.length" class="patches-wrap">
      <div class="patches-action-bar">
        <div class="notice-inline">
          敏感字段与内网地址以占位符脱敏展示，应用时将自动保留原用例对应值
        </div>
        <div class="apply-controls">
          <el-radio-group v-model="applyMode" size="small">
            <el-radio-button value="update_to_draft">更新原用例为草稿</el-radio-button>
            <el-radio-button value="clone_as_draft">另存为新草稿</el-radio-button>
          </el-radio-group>
          <el-button
            size="small"
            type="success"
            :disabled="selectedApplyIds.length === 0"
            :loading="applying"
            @click="onApplySelected"
          >
            应用所选补丁 ({{ selectedApplyIds.length }})
          </el-button>
        </div>
      </div>

      <div v-for="patch in patches" :key="patch.case_id" class="patch-card">
        <div class="patch-card__head">
          <div class="patch-card__left">
            <el-checkbox
              :model-value="selectedApplyIds.includes(patch.case_id)"
              :disabled="isApplyDisabled(patch)"
              @change="(val: boolean) => toggleApplyPatch(patch.case_id, val)"
            />
            <span class="mono num">#{{ patch.case_id }}</span>
            <strong>{{ patch.case_name }}</strong>
            <el-tag :type="statusTagType(patch.validation_status)" size="small">
              {{ patch.validation_status }}
            </el-tag>
            <el-tag v-if="patch.compacted" size="small" type="info">已瘦身压缩</el-tag>
            <el-tag v-if="patch.applied_at" size="small" type="success">
              已应用（{{ patch.applied_mode }} → #{{ patch.applied_case_id }}）
            </el-tag>
            <el-tag v-if="patch.apply_history?.length" size="small" type="info">
              应用历史 {{ patch.apply_history.length }} 次（仅保留最近 5 次应用记录）
            </el-tag>
          </div>
          <el-button link type="primary" size="small" @click="toggleExpand(patch.case_id)">
            {{ isExpanded(patch.case_id) ? '收起 Diff' : '查看 Diff' }}
          </el-button>
        </div>

        <div class="patch-card__meta">
          <span v-if="patch.reason" class="patch-reason">{{ patch.reason }}</span>
          <div v-if="patch.changed_fields.length" class="patch-changed-tags">
            <el-tag v-for="f in patch.changed_fields" :key="f" size="small" effect="plain">
              {{ f }}
            </el-tag>
          </div>
        </div>

        <ul v-if="patch.validation_errors.length" class="patch-msg-list is-error">
          <li v-for="(err, idx) in patch.validation_errors" :key="idx">{{ err }}</li>
        </ul>
        <ul v-if="patch.validation_warnings.length" class="patch-msg-list is-warn">
          <li v-for="(warn, idx) in patch.validation_warnings" :key="idx">{{ warn }}</li>
        </ul>

        <!-- 按需展开双栏 Diff -->
        <div v-if="isExpanded(patch.case_id)" class="patch-diff-body">
          <div v-if="patch.compacted" class="diff-empty">
            该补丁已瘦身压缩，仅保留应用审计摘要，暂不展示 Diff 详情。
          </div>
          <div v-else-if="patch.patched_fields === null" class="diff-empty">
            当前补丁未产出可用字段快照，请参考上方校验错误信息后重新生成。
          </div>
          <div v-else class="diff-fields">
            <div
              v-for="field in DIFF_FIELDS"
              :key="field"
              class="diff-field-row"
              :class="{ 'is-changed': patch.changed_fields.includes(field) }"
            >
              <div class="diff-field-name mono">{{ field }}</div>
              <div class="diff-panes">
                <div class="diff-pane">
                  <div class="diff-pane__label">原用例快照</div>
                  <pre class="diff-pre mono">{{
                    formatSortedJson(patch.original_snapshot?.[field] ?? null)
                  }}</pre>
                </div>
                <div class="diff-pane">
                  <div class="diff-pane__label">建议补丁</div>
                  <pre class="diff-pre mono">{{
                    formatSortedJson(patch.patched_fields?.[field] ?? null)
                  }}</pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 应用结果与漂移恢复 -->
    <div v-if="lastApplyResult?.applied.length" class="notice notice--ok">
      <span>
        已成功应用 {{ lastApplyResult.applied.length }} 条补丁至 draft（目标 ID：
        {{ lastApplyResult.applied.map((a) => `#${a.target_case_id}`).join('、') }}）。
      </span>
      <el-button link type="primary" @click="goDraftCases">前往草稿箱人工审核</el-button>
    </div>
    <div v-if="lastApplyResult?.skipped.length" class="notice notice--warn">
      <div>
        <strong>本次应用跳过 {{ lastApplyResult.skipped.length }} 条：</strong>
        <span v-for="(sk, idx) in lastApplyResult.skipped" :key="sk.case_id">
          #{{ sk.case_id }}（{{ sk.reason }}）<template v-if="idx < lastApplyResult.skipped.length - 1">；</template>
        </span>
      </div>
      <el-button
        v-if="driftSkippedIds.length"
        size="small"
        type="warning"
        plain
        :loading="generating"
        :disabled="generating"
        @click="onRegenerateDriftSkipped"
      >
        重新生成跳过项
      </el-button>
    </div>
  </section>
</template>

<style scoped lang="scss">
.fix-patch-hint {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--tp-ink-400);
}

.fix-patch-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.candidate-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--tp-line);
  border-radius: 6px;
  margin-bottom: 12px;
  max-height: 220px;
  overflow-y: auto;
}

.candidate-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;

  &.is-disabled {
    opacity: 0.65;
  }
}

.candidate-route {
  margin-left: 8px;
  font-size: 12px;
  color: var(--tp-ink-400);
}

.candidate-tags {
  display: flex;
  gap: 4px;
}

.patches-wrap {
  margin-top: 12px;
}

.patches-action-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}

.notice-inline {
  font-size: 12px;
  color: var(--tp-ink-500);
}

.apply-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.patch-card {
  border: 1px solid var(--tp-line);
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 10px;
}

.patch-card__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.patch-card__left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.patch-card__meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  font-size: 13px;
  color: var(--tp-ink-700);
}

.patch-changed-tags {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.patch-msg-list {
  margin: 6px 0 0;
  padding-left: 18px;
  font-size: 12px;

  &.is-error {
    color: var(--tp-failed);
  }
  &.is-warn {
    color: #b45309;
  }
}

.patch-diff-body {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--tp-line);
}

.diff-empty {
  font-size: 12px;
  color: var(--tp-ink-500);
}

.diff-field-row {
  border: 1px solid var(--tp-line);
  border-radius: 6px;
  padding: 8px;
  margin-bottom: 8px;

  &.is-changed {
    border-color: var(--tp-signal);
    background: #fffaf5;
  }
}

.diff-field-name {
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 6px;
}

.diff-panes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.diff-pane {
  min-width: 0;
}

.diff-pane__label {
  font-size: 11px;
  color: var(--tp-ink-400);
  margin-bottom: 4px;
}

.diff-pre {
  margin: 0;
  padding: 8px;
  background: var(--tp-bg-soft, #f8fafc);
  border-radius: 4px;
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
