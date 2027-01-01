<!-- 本项目编码格式：UTF-8（无 BOM）。 -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox, type UploadFile } from 'element-plus'
import { MagicStick, Refresh, VideoPlay } from '@element-plus/icons-vue'
import yaml from 'js-yaml'
import { archiveCase } from '@/api/cases'
import {
  analyzeImpact,
  generateFixHints,
  getImpactDetail,
  listImpacts,
  remapOrphans,
  triggerRegression,
} from '@/api/impact'
import { getApiVersionDetail, listApiVersions } from '@/api/parse'
import StatusTag from '@/components/common/StatusTag.vue'
import FixPatchPanel from '@/components/impact/FixPatchPanel.vue'
import { formatDateTime, truncate } from '@/utils/format'
import type {
  AnalyzeResult,
  ApiVersionDetail,
  ApiVersionSummary,
  ImpactDetail,
  ImpactSummary,
  OrphanRemapItem,
  OrphanRemapSkipped,
  RegressionResult,
} from '@/types'

const MAX_DOC_BYTES = 2_000_000
const router = useRouter()
const activeTab = ref<'analysis' | 'versions'>('analysis')

// ---- 版本列表 ----
const versions = ref<ApiVersionSummary[]>([])
const versionsTotal = ref(0)
const versionsLoading = ref(false)
const selectedVersionDetail = ref<ApiVersionDetail | null>(null)
const versionDetailLoading = ref(false)

async function loadVersions(): Promise<void> {
  versionsLoading.value = true
  try {
    const page = await listApiVersions({ page: 1, page_size: 50 })
    versions.value = page.items
    versionsTotal.value = page.total
  } catch {
    // why：拦截器已提示
  } finally {
    versionsLoading.value = false
  }
}

async function openVersionDetail(version: string): Promise<void> {
  versionDetailLoading.value = true
  try {
    selectedVersionDetail.value = await getApiVersionDetail(version)
  } catch {
    selectedVersionDetail.value = null
  } finally {
    versionDetailLoading.value = false
  }
}

function goCasesByOperation(operationId: string): void {
  void router.push({ path: '/cases', query: { operation_id: operationId } })
}

// ---- 发起影响分析 ----
const docText = ref('')
const oldVersion = ref<string>('')
const newVersion = ref<string>('')
const analyzing = ref(false)

function handleFileChange(file: UploadFile): void {
  const raw = file.raw
  if (!raw) return
  if (raw.size > MAX_DOC_BYTES) {
    ElMessage.error('文档超过 2MB 上限（对应后端 swagger.max_upload_bytes），请先裁剪后再上传')
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    docText.value = String(reader.result ?? '')
  }
  reader.onerror = () => {
    ElMessage.error('文件读取失败，请重试或改用粘贴方式')
  }
  reader.readAsText(raw)
}

function parseDocument(): Record<string, unknown> | null {
  const text = docText.value.trim()
  if (!text) {
    ElMessage.warning('请先粘贴或上传 OpenAPI 3.x 文档')
    return null
  }
  if (new TextEncoder().encode(text).length > MAX_DOC_BYTES) {
    ElMessage.error('文档超过 2MB 上限（对应后端 swagger.max_upload_bytes），拒绝分析')
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    try {
      parsed = yaml.load(text)
    } catch {
      ElMessage.error('文档既不是合法 JSON，也不是合法 YAML')
      return null
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    ElMessage.error('文档必须是对象结构（OpenAPI 3.x）')
    return null
  }
  const doc = parsed as Record<string, unknown>
  if (!doc.paths || typeof doc.paths !== 'object') {
    ElMessage.error('文档缺少 paths 字段，不是有效的 OpenAPI 3.x 文档')
    return null
  }
  return doc
}

// ---- 历史列表与详情 ----
const history = ref<ImpactSummary[]>([])
const historyTotal = ref(0)
const historyLoading = ref(false)
const historyFilter = reactive({ page: 1, page_size: 10 })

const detailLoading = ref(false)
const selectedDetail = ref<ImpactDetail | null>(null)
const analysisWarnings = ref<string[]>([])
const lastRegression = ref<RegressionResult | null>(null)
const regressionRunning = ref(false)
const hintLoading = ref(false)
const remapping = ref(false)
const remapTargets = reactive<Record<string, string>>({})
const lastRemapSkipped = ref<OrphanRemapSkipped[]>([])

interface OrphanRemapRow {
  rowKey: string
  case_id: number
  name: string
  status: string | null
  resolved: boolean
  remapped: boolean
  current_operation_id: string
  old_operation_id: string
  explicitOldOp: boolean
}

const orphanRemapRows = computed<OrphanRemapRow[]>(() => {
  const list = selectedDetail.value?.orphaned_cases || []
  const out: OrphanRemapRow[] = []
  for (const item of list) {
    const matched = item.matched_operation_ids
    const remapped = Array.isArray(matched) && matched.length === 0
    const resolved = item.status === 'archived' || remapped
    const status = item.status ?? null
    const currentOp = item.operation_id || ''
    if (Array.isArray(matched) && matched.length > 1) {
      for (const oldOp of matched) {
        out.push({
          rowKey: `${item.case_id}::${oldOp}`,
          case_id: item.case_id,
          name: item.name,
          status,
          resolved,
          remapped: false,
          current_operation_id: currentOp,
          old_operation_id: oldOp,
          explicitOldOp: true,
        })
      }
    } else {
      // why：已迁移用例的 operation_id 已指向新接口，不能再当作"原 operation_id"展示
      const oldOp = remapped ? '' : (matched?.[0] || item.operation_id || '')
      out.push({
        rowKey: `${item.case_id}::${oldOp}`,
        case_id: item.case_id,
        name: item.name,
        status,
        resolved,
        remapped,
        current_operation_id: currentOp,
        old_operation_id: oldOp,
        explicitOldOp: Boolean(
          !remapped && matched && matched.length === 1 && matched[0] && matched[0] !== item.operation_id,
        ),
      })
    }
  }
  return out
})

const hasUnresolvedOrphans = computed(() => orphanRemapRows.value.some((row) => !row.resolved))

function initRemapTargets(detail: ImpactDetail): void {
  Object.keys(remapTargets).forEach((k) => {
    delete remapTargets[k]
  })
  const remap = detail.suggested_remap || {}
  for (const item of detail.orphaned_cases || []) {
    const matched = item.matched_operation_ids
    const remapped = Array.isArray(matched) && matched.length === 0
    const resolved = item.status === 'archived' || remapped
    if (resolved) continue
    if (Array.isArray(matched) && matched.length > 1) {
      for (const oldOp of matched) {
        remapTargets[`${item.case_id}::${oldOp}`] = remap[oldOp] || ''
      }
    } else {
      const oldOp = matched?.[0] || item.operation_id || ''
      remapTargets[`${item.case_id}::${oldOp}`] = remap[oldOp] || ''
    }
  }
}

async function loadHistory(): Promise<void> {
  historyLoading.value = true
  try {
    const page = await listImpacts({
      page: historyFilter.page,
      page_size: historyFilter.page_size,
    })
    history.value = page.items
    historyTotal.value = page.total
  } catch {
    // why：拦截器已提示
  } finally {
    historyLoading.value = false
  }
}

function toDetailFromAnalyze(res: AnalyzeResult): ImpactDetail {
  return {
    analysis_id: res.analysis_id,
    old_version: res.old_version,
    new_version: res.new_version,
    added_ops: res.added_ops,
    removed_ops: res.removed_ops,
    changed_ops: res.changed_ops,
    breaking_changed_ops: res.breaking_changed_ops,
    breaking_details: res.breaking_details ?? {},
    affected_cases: res.affected_cases,
    affected_summary: res.affected_summary,
    orphaned_case_ids: res.orphaned_case_ids,
    orphaned_cases: [],
    suggested_remap: res.suggested_remap,
    untested_ops: res.untested_ops,
    has_fix_hint: res.has_fix_hint,
    fix_hint_endpoint: res.fix_hint_endpoint,
    ai_fix_hint: null,
    ai_fix_patches: null,
    has_fix_patches: false,
    last_regression_at: null,
    last_regression_task_id: null,
    last_regression_task_status: null,
    last_regression_executed_count: null,
    created_at: new Date().toISOString(),
  }
}

let selectSeq = 0

async function selectAnalysis(analysisId: number): Promise<void> {
  const seq = ++selectSeq
  detailLoading.value = true
  lastRegression.value = null
  lastRemapSkipped.value = []
  try {
    const detail = await getImpactDetail(analysisId)
    if (seq !== selectSeq) return
    selectedDetail.value = detail
    analysisWarnings.value = []
    initRemapTargets(detail)
  } catch {
    // why：拦截器已提示
  } finally {
    if (seq === selectSeq) detailLoading.value = false
  }
}

async function submitAnalyze(): Promise<void> {
  const doc = parseDocument()
  if (!doc) return
  analyzing.value = true
  lastRegression.value = null
  lastRemapSkipped.value = []
  try {
    const res = await analyzeImpact({
      document: doc,
      old_version: oldVersion.value || null,
      new_version: newVersion.value.trim() || null,
    })
    ElMessage.success(
      `分析完成（#${res.analysis_id}）：破坏性变更 ${res.breaking_changed_ops.length} 项，受影响用例 ${res.affected_cases.length} 条`,
    )
    analysisWarnings.value = res.warnings || []
    selectedDetail.value = toDetailFromAnalyze(res)
    // 回拉一次完整详情以填充孤儿用例明细
    if (res.orphaned_case_ids.length > 0) {
      const full = await getImpactDetail(res.analysis_id).catch(() => null)
      if (full) {
        selectedDetail.value = full
        initRemapTargets(full)
      }
    }
    historyFilter.page = 1
    void loadHistory()
    void loadVersions()
  } catch {
    // why：拦截器已提示
  } finally {
    analyzing.value = false
  }
}

async function onTriggerRegression(): Promise<void> {
  if (!selectedDetail.value) return
  const targetId = selectedDetail.value.analysis_id
  regressionRunning.value = true
  try {
    const res = await triggerRegression(targetId)
    if (selectedDetail.value?.analysis_id === targetId) {
      lastRegression.value = res
    }
    ElMessage.success(
      `已发起回归任务 #${res.task_id}（执行 ${res.executed_count} 条，过滤 ${res.dropped_count} 条）`,
    )
    const fresh = await getImpactDetail(targetId).catch(() => null)
    if (fresh && selectedDetail.value?.analysis_id === targetId) selectedDetail.value = fresh
    void loadHistory()
  } catch {
    // why：拦截器已提示
  } finally {
    regressionRunning.value = false
  }
}

function goTaskHighlight(taskId: number | string): void {
  void router.push({ path: '/tasks', query: { highlight: String(taskId) } })
}

async function onGenerateFixHints(): Promise<void> {
  if (!selectedDetail.value) return
  const targetId = selectedDetail.value.analysis_id
  hintLoading.value = true
  try {
    const res = await generateFixHints(targetId)
    if (res.ai_fix_hint) {
      if (selectedDetail.value?.analysis_id === targetId) {
        selectedDetail.value = { ...selectedDetail.value, ai_fix_hint: res.ai_fix_hint }
      }
      ElMessage.success('已生成 AI 修复建议')
    } else {
      ElMessage.warning('未能生成有效建议（LLM 超时或不可用，不影响规则分析）')
    }
  } catch {
    // why：拦截器已提示
  } finally {
    hintLoading.value = false
  }
}

async function onRemapOrphans(): Promise<void> {
  if (!selectedDetail.value) return
  const items: OrphanRemapItem[] = []
  for (const row of orphanRemapRows.value) {
    if (row.resolved) continue
    const target = (remapTargets[row.rowKey] || '').trim()
    if (target) {
      items.push(
        row.explicitOldOp
          ? { case_id: row.case_id, new_operation_id: target, old_operation_id: row.old_operation_id }
          : { case_id: row.case_id, new_operation_id: target },
      )
    }
  }
  if (items.length === 0) {
    ElMessage.warning('请先为孤儿用例填写目标 operation_id')
    return
  }
  const targetId = selectedDetail.value.analysis_id
  remapping.value = true
  try {
    const res = await remapOrphans(targetId, items)
    const skipped = res.skipped || []
    if (skipped.length === 0) {
      ElMessage.success(`已完成 ${res.remapped.length} 条孤儿用例迁移（已置为 draft 待审核）`)
    } else {
      ElMessage.warning(
        `迁移完成：成功 ${res.remapped.length} 条，跳过 ${skipped.length} 条`,
      )
    }
    await selectAnalysis(targetId)
    if (selectedDetail.value?.analysis_id === targetId) {
      lastRemapSkipped.value = skipped
    }
  } catch {
    // why：拦截器已提示
  } finally {
    remapping.value = false
  }
}

async function onArchiveOrphan(caseId: number): Promise<void> {
  if (!selectedDetail.value) return
  try {
    await ElMessageBox.confirm(`确定归档孤儿用例 #${caseId}？归档后不再参与执行。`, '归档确认', {
      type: 'warning',
      confirmButtonText: '归档',
      cancelButtonText: '取消',
    })
    await archiveCase(caseId)
    ElMessage.success(`用例 #${caseId} 已归档`)
    await selectAnalysis(selectedDetail.value.analysis_id)
  } catch {
    // why：取消或拦截器已提示
  }
}

function goGenerateUntested(): void {
  if (!selectedDetail.value?.untested_ops.length) return
  const ops = selectedDetail.value.untested_ops.slice(0, 20).join(',')
  void router.push({ path: '/generate', query: { operation_ids: ops } })
}

const regressionDroppedText = computed(() => {
  if (!lastRegression.value) return ''
  const entries = Object.entries(lastRegression.value.dropped_reasons || {})
  return entries.map(([cid, reason]) => `#${cid}: ${reason}`).join('；')
})

function onHistoryPageChange(page: number): void {
  historyFilter.page = page
  void loadHistory()
}

onMounted(() => {
  void loadVersions()
  void loadHistory()
})
</script>

<template>
  <div class="page">
    <header class="page__header">
      <div>
        <h1 class="page__title">变更影响</h1>
        <p class="page__desc">比对 OpenAPI 契约变化，定位破坏性变更、受影响与孤儿用例，并一键触发回归</p>
      </div>
      <div class="header-actions">
        <el-button
          :type="activeTab === 'analysis' ? 'primary' : 'default'"
          plain
          @click="activeTab = 'analysis'"
        >
          影响分析工作台
        </el-button>
        <el-button
          :type="activeTab === 'versions' ? 'primary' : 'default'"
          plain
          @click="activeTab = 'versions'"
        >
          OpenAPI 版本库 ({{ versionsTotal }})
        </el-button>
      </div>
    </header>

    <template v-if="activeTab === 'analysis'">
      <div class="impact-grid">
        <!-- 发起分析 -->
        <section class="panel impact-card">
          <div class="impact-card__head">
            <h3 class="impact-card__title">发起版本对比分析</h3>
            <el-upload
              :auto-upload="false"
              :show-file-list="false"
              accept=".json,.yaml,.yml,.txt"
              @change="handleFileChange"
            >
              <el-button size="small">上传文件</el-button>
            </el-upload>
          </div>
          <div class="impact-version-row">
            <el-select
              v-model="oldVersion"
              placeholder="对比基线（默认最新快照）"
              clearable
              style="flex: 1"
            >
              <el-option
                v-for="v in versions"
                :key="v.id"
                :label="`${v.version} (${v.operation_count} 接口)`"
                :value="v.version"
              />
            </el-select>
            <el-input
              v-model="newVersion"
              placeholder="新版本号（留空自动递增）"
              style="flex: 1"
              maxlength="64"
            />
          </div>
          <el-input
            v-model="docText"
            type="textarea"
            :rows="10"
            placeholder="粘贴新版 OpenAPI 3.x 文档（JSON / YAML），或点右上角上传文件"
            class="mono"
          />
          <div class="impact-card__foot">
            <span class="impact-hint">单次文档上限 2MB</span>
            <el-button type="primary" :loading="analyzing" @click="submitAnalyze">开始分析</el-button>
          </div>
        </section>

        <!-- 历史分析记录 -->
        <section class="panel impact-card">
          <div class="impact-card__head">
            <h3 class="impact-card__title">分析历史记录</h3>
            <el-button size="small" :icon="Refresh" @click="loadHistory">刷新</el-button>
          </div>
          <el-table v-loading="historyLoading" :data="history" stripe size="small">
            <el-table-column label="ID" width="60">
              <template #default="{ row }">
                <span class="mono num">#{{ row.analysis_id }}</span>
              </template>
            </el-table-column>
            <el-table-column label="版本对比" min-width="120">
              <template #default="{ row }">
                <span class="mono">{{ row.old_version ?? '初始' }} → {{ row.new_version }}</span>
              </template>
            </el-table-column>
            <el-table-column label="Breaking" width="76" align="center">
              <template #default="{ row }">
                <el-tag :type="row.breaking_count > 0 ? 'danger' : 'success'" size="small">
                  {{ row.breaking_count }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="受影响" width="68" align="center">
              <template #default="{ row }">
                <span class="num">{{ row.affected_count }}</span>
              </template>
            </el-table-column>
            <el-table-column label="时间" width="122">
              <template #default="{ row }">
                <span class="mono num">{{ formatDateTime(row.created_at) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="72" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" @click="selectAnalysis(row.analysis_id)">
                  查看
                </el-button>
              </template>
            </el-table-column>
          </el-table>
          <div class="pager">
            <el-pagination
              :current-page="historyFilter.page"
              :page-size="historyFilter.page_size"
              :total="historyTotal"
              layout="total, prev, pager, next"
              small
              @current-change="onHistoryPageChange"
            />
          </div>
        </section>
      </div>

      <!-- 分析详情 -->
      <section v-if="selectedDetail" v-loading="detailLoading" class="panel impact-detail">
        <div class="impact-detail__head">
          <div>
            <h3 class="impact-card__title">
              分析结果 #{{ selectedDetail.analysis_id }}
              <span class="mono impact-detail__ver">
                （{{ selectedDetail.old_version ?? '初始基线' }} → {{ selectedDetail.new_version }}）
              </span>
            </h3>
          </div>
          <div class="impact-detail__actions">
            <el-button
              v-if="selectedDetail.has_fix_hint"
              :icon="MagicStick"
              :loading="hintLoading"
              @click="onGenerateFixHints"
            >
              生成 AI 修复建议
            </el-button>
            <el-button
              type="primary"
              :icon="VideoPlay"
              :disabled="selectedDetail.affected_cases.length === 0"
              :loading="regressionRunning"
              @click="onTriggerRegression"
            >
              一键回归
            </el-button>
          </div>
        </div>

        <div class="kpi-row">
          <div class="kpi-item">
            <span class="kpi-item__num is-danger">{{ selectedDetail.breaking_changed_ops.length }}</span>
            <span class="kpi-item__label">破坏性变更接口</span>
          </div>
          <div class="kpi-item">
            <span class="kpi-item__num is-warn">{{ selectedDetail.affected_cases.length }}</span>
            <span class="kpi-item__label">受影响用例</span>
          </div>
          <div class="kpi-item">
            <span class="kpi-item__num">{{ selectedDetail.orphaned_case_ids.length }}</span>
            <span class="kpi-item__label">孤儿用例</span>
          </div>
          <div class="kpi-item">
            <span class="kpi-item__num">{{ selectedDetail.untested_ops.length }}</span>
            <span class="kpi-item__label">未覆盖接口</span>
          </div>
        </div>

        <div v-if="analysisWarnings.length" class="notice notice--warn">
          <strong>解析告警：</strong>
          <span>{{ analysisWarnings.join('；') }}</span>
        </div>

        <div v-if="lastRegression" class="notice notice--ok">
          <span>
            回归任务 <strong class="mono">#{{ lastRegression.task_id }}</strong>（{{
              lastRegression.task_status
            }}）：实际执行 {{ lastRegression.executed_count }} 条，过滤
            {{ lastRegression.dropped_count }} 条
            <template v-if="regressionDroppedText">（{{ regressionDroppedText }}）</template>
          </span>
          <el-button link type="primary" @click="goTaskHighlight(lastRegression.task_id)">
            查看回归任务
          </el-button>
        </div>
        <div v-else-if="selectedDetail.last_regression_task_id" class="notice notice--info">
          <span>
            最近回归任务 <strong class="mono">#{{ selectedDetail.last_regression_task_id }}</strong>
            <template v-if="selectedDetail.last_regression_task_status">
              （状态：{{ selectedDetail.last_regression_task_status }}）
            </template>
            ，执行 {{ selectedDetail.last_regression_executed_count ?? 0 }} 条
          </span>
          <el-button
            link
            type="primary"
            @click="goTaskHighlight(selectedDetail.last_regression_task_id)"
          >
            定位任务
          </el-button>
        </div>

        <div v-if="selectedDetail.ai_fix_hint?.suggestion" class="notice notice--ai">
          <strong>AI 修复建议：</strong>
          <span>{{ selectedDetail.ai_fix_hint.suggestion }}</span>
        </div>

        <!-- Breaking 明细 -->
        <div v-if="selectedDetail.breaking_changed_ops.length" class="detail-block">
          <h4 class="detail-block__title">破坏性变更接口及原因</h4>
          <div
            v-for="op in selectedDetail.breaking_changed_ops"
            :key="op"
            class="breaking-item"
          >
            <span class="mono breaking-item__op">{{ op }}</span>
            <div class="breaking-item__reasons">
              <el-tag
                v-for="(reason, idx) in selectedDetail.breaking_details[op] || ['契约发生变化']"
                :key="idx"
                type="danger"
                effect="light"
                size="small"
              >
                {{ reason }}
              </el-tag>
            </div>
          </div>
        </div>

        <!-- 受影响用例 -->
        <div v-if="selectedDetail.affected_cases.length" class="detail-block">
          <h4 class="detail-block__title">受影响用例</h4>
          <el-table :data="selectedDetail.affected_cases" size="small" stripe>
            <el-table-column label="ID" width="70">
              <template #default="{ row }">
                <span class="mono num">#{{ row.case_id }}</span>
              </template>
            </el-table-column>
            <el-table-column label="名称" prop="name" min-width="160" />
            <el-table-column label="方法" prop="method" width="82" />
            <el-table-column label="路径" prop="path" min-width="140" />
            <el-table-column label="现态" width="90">
              <template #default="{ row }">
                <StatusTag v-if="row.status" :status="row.status" />
                <span v-else>—</span>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <!-- AI 自愈补丁工作台 -->
        <FixPatchPanel
          v-if="selectedDetail.affected_cases.length || selectedDetail.has_fix_patches"
          :detail="selectedDetail"
          @updated="selectAnalysis(selectedDetail.analysis_id)"
        />

        <!-- 孤儿用例迁移 -->
        <div v-if="selectedDetail.orphaned_cases.length" class="detail-block">
          <div class="detail-block__head">
            <h4 class="detail-block__title">孤儿用例迁移建议（已移除接口绑定）</h4>
            <el-button
              size="small"
              type="primary"
              :disabled="!hasUnresolvedOrphans"
              :loading="remapping"
              @click="onRemapOrphans"
            >
              确认迁移（落草稿）
            </el-button>
          </div>
          <el-table :data="orphanRemapRows" size="small" stripe>
            <el-table-column label="ID" width="70">
              <template #default="{ row }">
                <span class="mono num">#{{ row.case_id }}</span>
              </template>
            </el-table-column>
            <el-table-column label="用例名称" prop="name" min-width="140" />
            <el-table-column label="现态" width="110">
              <template #default="{ row }">
                <StatusTag v-if="row.status" :status="row.status" />
                <span v-else>—</span>
              </template>
            </el-table-column>
            <el-table-column label="原 operation_id" min-width="140">
              <template #default="{ row }">
                <span class="mono">{{ row.remapped ? '—（已迁移）' : (row.old_operation_id || '—') }}</span>
              </template>
            </el-table-column>
            <el-table-column label="目标 operation_id" min-width="200">
              <template #default="{ row }">
                <el-input
                  v-model="remapTargets[row.rowKey]"
                  size="small"
                  class="mono"
                  :disabled="row.resolved"
                  :placeholder="
                    row.status === 'archived'
                      ? '已归档，无需迁移'
                      : row.remapped
                        ? (row.current_operation_id ? `已迁移至 ${row.current_operation_id}` : '已迁移')
                        : '填写新版本 operation_id'
                  "
                />
              </template>
            </el-table-column>
            <el-table-column label="处置" width="84">
              <template #default="{ row }">
                <el-button
                  link
                  type="warning"
                  size="small"
                  :disabled="row.resolved"
                  @click="onArchiveOrphan(row.case_id)"
                >
                  {{ row.status === 'archived' ? '已归档' : row.remapped ? '已迁移' : '归档' }}
                </el-button>
              </template>
            </el-table-column>
          </el-table>
          <div v-if="lastRemapSkipped.length" class="notice notice--warn orphan-skipped">
            <div>
              <strong>本次迁移跳过 {{ lastRemapSkipped.length }} 条：</strong>
              <span v-for="(sk, idx) in lastRemapSkipped" :key="`${sk.case_id}-${idx}`">
                #{{ sk.case_id }}（{{ sk.reason }}）<template v-if="idx < lastRemapSkipped.length - 1">；</template>
              </span>
            </div>
          </div>
        </div>

        <!-- 未覆盖接口 -->
        <div v-if="selectedDetail.untested_ops.length" class="detail-block">
          <div class="detail-block__head">
            <h4 class="detail-block__title">
              未覆盖接口（{{ selectedDetail.untested_ops.length }} 个）
            </h4>
            <el-button size="small" plain :icon="MagicStick" @click="goGenerateUntested">
              去 AI 生成补充用例
            </el-button>
          </div>
          <div class="tag-cloud">
            <el-tag
              v-for="op in selectedDetail.untested_ops.slice(0, 40)"
              :key="op"
              size="small"
              effect="plain"
              class="mono"
            >
              {{ op }}
            </el-tag>
          </div>
        </div>
      </section>
    </template>

    <!-- OpenAPI 版本库 -->
    <template v-else>
      <section class="panel version-panel">
        <div class="impact-card__head">
          <h3 class="impact-card__title">已入库 OpenAPI 版本快照</h3>
          <el-button size="small" :icon="Refresh" @click="loadVersions">刷新</el-button>
        </div>
        <el-table v-loading="versionsLoading" :data="versions" stripe>
          <el-table-column label="版本号" min-width="120">
            <template #default="{ row }">
              <span class="mono">{{ row.version }}</span>
            </template>
          </el-table-column>
          <el-table-column label="接口数" prop="operation_count" width="90" align="center" />
          <el-table-column label="指纹版本" prop="hash_version" width="90" align="center" />
          <el-table-column label="入库时间" width="140">
            <template #default="{ row }">
              <span class="mono num">{{ formatDateTime(row.created_at) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="110" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openVersionDetail(row.version)">
                查看接口
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </section>

      <section v-if="selectedVersionDetail" v-loading="versionDetailLoading" class="panel version-detail">
        <div class="impact-card__head">
          <h3 class="impact-card__title">
            版本 <span class="mono">{{ selectedVersionDetail.version }}</span> 接口清单（{{
              selectedVersionDetail.operation_count
            }}）
          </h3>
        </div>
        <el-table :data="selectedVersionDetail.operations" size="small" stripe>
          <el-table-column label="operation_id" min-width="170">
            <template #default="{ row }">
              <span class="mono" :title="row.operation_id">{{ truncate(row.operation_id, 32) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="方法" prop="method" width="80" />
          <el-table-column label="路径" prop="path" min-width="160" />
          <el-table-column label="鉴权" width="84" align="center">
            <template #default="{ row }">
              <el-tag v-if="row.requires_auth === true" size="small" type="warning">需鉴权</el-tag>
              <el-tag v-else-if="row.requires_auth === false" size="small" type="info">公开</el-tag>
              <span v-else>—</span>
            </template>
          </el-table-column>
          <el-table-column label="必填项" min-width="160">
            <template #default="{ row }">
              <span class="mono">{{ row.required_fields.join(', ') || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="110" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="goCasesByOperation(row.operation_id)">
                关联用例
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </section>
    </template>
  </div>
</template>

<style scoped lang="scss">
.header-actions {
  display: flex;
  gap: 8px;
}

.impact-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
  gap: 16px;
  margin-bottom: 16px;
}

.impact-grid > * {
  min-width: 0;
}

@media (max-width: 1024px) {
  .impact-grid {
    grid-template-columns: 1fr;
  }
}

.impact-card,
.impact-detail,
.version-panel,
.version-detail {
  padding: 16px;
}

.version-detail {
  margin-top: 16px;
}

.impact-card__head,
.impact-detail__head,
.detail-block__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.impact-card__title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--tp-ink-900);
}

.impact-version-row {
  display: flex;
  gap: 10px;
  margin-bottom: 10px;
}

.impact-card__foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 10px;
}

.impact-hint {
  font-size: 12px;
  color: var(--tp-ink-400);
}

.pager {
  display: flex;
  justify-content: flex-end;
  padding-top: 10px;
}

.impact-detail__ver {
  font-size: 13px;
  color: var(--tp-ink-500);
}

.impact-detail__actions {
  display: flex;
  gap: 8px;
}

.kpi-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  margin-bottom: 14px;
}

.kpi-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 12px 8px;
  border: 1px solid var(--tp-line);
  border-radius: 8px;
}

.kpi-item__num {
  font-size: 22px;
  font-weight: 700;
  color: var(--tp-ink-900);

  &.is-danger {
    color: var(--tp-failed);
  }
  &.is-warn {
    color: var(--tp-signal);
  }
}

.kpi-item__label {
  font-size: 12px;
  color: var(--tp-ink-400);
}

.notice {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  margin-bottom: 12px;
  font-size: 13px;
}

.notice--warn {
  background: #fff7ed;
  border: 1px solid #fed7aa;
  color: #9a3412;
}

.notice--ok {
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  color: #166534;
}

.notice--info,
.notice--ai {
  background: var(--tp-pending-soft);
  border: 1px solid var(--tp-line);
  color: var(--tp-ink-700);
}

.detail-block {
  margin-top: 16px;
}

.detail-block__title {
  margin: 0 0 8px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--tp-ink-700);
}

.orphan-skipped {
  margin-top: 10px;
  margin-bottom: 0;
}

.breaking-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--tp-line);
  border-radius: 6px;
  margin-bottom: 8px;
}

.breaking-item__op {
  font-weight: 600;
  color: var(--tp-ink-900);
}

.breaking-item__reasons {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.tag-cloud {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
</style>
