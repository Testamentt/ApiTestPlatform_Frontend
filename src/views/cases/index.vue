<!-- 本项目编码格式：UTF-8（无 BOM）。 -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import {
  archiveCase,
  batchArchiveCases,
  batchConfirmCases,
  batchDeleteCases,
  confirmCase,
  createCase,
  deleteCase,
  listCases,
  updateCase,
} from '@/api/cases'
import { createTask } from '@/api/tasks'
import AssertionEditor from '@/components/cases/AssertionEditor.vue'
import StepEditor from '@/components/cases/StepEditor.vue'
import StatusTag from '@/components/common/StatusTag.vue'
import { formatTime, truncate } from '@/utils/format'
import { createDefaultStep, hasTemplateSyntax } from '@/utils/steps'
import type {
  AssertionItem,
  BatchCaseResult,
  CaseCreate,
  CaseStatus,
  CaseStep,
  CaseTypeValue,
  CaseUpdate,
  HttpMethod,
  ListCasesParams,
  TestCase,
} from '@/types'

const route = useRoute()
const router = useRouter()

// ---- 查询过滤 ----
const filter = reactive<{
  page: number
  page_size: number
  status: '' | CaseStatus
  method: '' | HttpMethod
  operation_id: string
  keyword: string
}>({
  page: 1,
  page_size: 20,
  status: '',
  method: '',
  operation_id: '',
  keyword: '',
})

const rows = ref<TestCase[]>([])
const total = ref(0)
const loading = ref(false)

const METHOD_OPTIONS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const STATUS_OPTIONS: { label: string; value: CaseStatus }[] = [
  { label: '草稿', value: 'draft' },
  { label: '已激活', value: 'active' },
  { label: '已归档', value: 'archived' },
]
const SOURCE_LABEL: Record<string, string> = { manual: '手工', ai: 'AI 生成', swagger: 'Swagger' }

// why 用 el-tag 而非 StatusTag：StatusTag 的色板属于「执行状态」（草稿/执行中/失败），
// 把前置条件塞进去会让「这标的是用例状态还是请求形态」读不出来。
const CASE_TYPE_OPTIONS: { label: string; value: CaseTypeValue }[] = [
  { label: '正向', value: 'positive' },
  { label: '未鉴权', value: 'anonymous' },
  { label: '无效令牌', value: 'invalid_token' },
  { label: '资源不存在', value: 'missing_resource' },
]
const CASE_TYPE_LABEL: Record<CaseTypeValue, string> = {
  positive: '正向',
  anonymous: '未鉴权',
  invalid_token: '无效令牌',
  missing_resource: '资源不存在',
}
// why：反向用例是「期望被拒」，视觉上要与正向区分，否则列表扫一遍看不出异常形态
const CASE_TYPE_TAG: Record<CaseTypeValue, 'success' | 'info' | 'warning' | 'danger'> = {
  positive: 'success',
  anonymous: 'info',
  invalid_token: 'warning',
  missing_resource: 'danger',
}

/**
 * 枚举值收窄。
 *
 * why 不直接 `value as CaseTypeValue`：那等于宣称任意字符串都是合法枚举，
 * 后端将来加值（或拼错）时前端会把未知类型静默当成 info 色放过。
 * why 用 in 而非 Object.hasOwn：tsconfig 的 lib 是 ES2020，hasOwn 属 ES2022 过不了 vue-tsc。
 */
function isCaseType(value: string): value is CaseTypeValue {
  return value in CASE_TYPE_LABEL
}

// why 形参放宽到 string：后端新增枚举值时旧前端不该整列渲染成空白，查不到就原样回显
function caseTypeLabel(value: string): string {
  return isCaseType(value) ? CASE_TYPE_LABEL[value] : value
}

// why：反向用例与正向用例要一眼可分——把「期望被拒」标成绿色成功色，
// 审核人就会当成正常用例放过
function caseTypeTag(value: string): 'success' | 'info' | 'warning' | 'danger' {
  return isCaseType(value) ? CASE_TYPE_TAG[value] : 'info'
}

let loadCasesSeq = 0

async function loadCases(options: { allowClamp?: boolean } = {}): Promise<void> {
  const allowClamp = options.allowClamp ?? true
  const seq = ++loadCasesSeq
  loading.value = true
  try {
    const query: ListCasesParams = { page: filter.page, page_size: filter.page_size }
    if (filter.status) query.status = filter.status
    if (filter.method) query.method = filter.method
    if (filter.operation_id.trim()) query.operation_id = filter.operation_id.trim()
    if (filter.keyword.trim()) query.keyword = filter.keyword.trim()
    const page = await listCases(query)
    if (seq !== loadCasesSeq) return
    // why：删光尾页条目后留在空页会误导用户以为无数据，收敛回最大有效页并重拉一次
    if (allowClamp && page.items.length === 0 && filter.page > 1 && page.total > 0) {
      const clampedPage = Math.max(1, Math.ceil(page.total / filter.page_size))
      if (clampedPage !== filter.page) {
        filter.page = clampedPage
        await loadCases({ allowClamp: false })
        return
      }
    }
    rows.value = page.items
    total.value = page.total
  } catch {
    // why：错误已由拦截器统一提示
  } finally {
    if (seq === loadCasesSeq) loading.value = false
  }
}

function onSearch(): void {
  filter.page = 1
  void loadCases()
}

function onReset(): void {
  filter.status = ''
  filter.method = ''
  filter.operation_id = ''
  filter.keyword = ''
  filter.page = 1
  void loadCases()
}

function onPageChange(page: number): void {
  filter.page = page
  void loadCases()
}

function onSizeChange(size: number): void {
  filter.page_size = size
  filter.page = 1
  void loadCases()
}

// ---- 新建 / 编辑表单 ----
const dialogVisible = ref(false)
const editingId = ref<number | null>(null)
const saving = ref(false)
const formRef = ref<FormInstance>()
// why 只读快照而非表单项：headers 是「一个鉴权头 + 占位符值」，后端为防凭据落盘收得很紧；
// 给用户一个可编辑输入框，等于把「把真 key 写进用例」变成一次误操作
const editingHeaders = ref<Record<string, string> | null>(null)
const hadOriginalAssertions = ref(false)
const assertionsValid = ref(true)
const caseMode = ref<'single' | 'multi'>('single')
const wasMultiStep = ref(false)
const stepsValid = ref(true)
const cachedMultiSteps = ref<CaseStep[] | null>(null)
const headersText = computed(() =>
  editingHeaders.value
    ? Object.entries(editingHeaders.value)
        .map(([key, value]) => `${key}: ${value}`)
        .join('\n')
    : '',
)
const form = reactive({
  name: '',
  method: 'GET' as HttpMethod,
  path: '',
  operation_id: '',
  expected_status: 200,
  // why 默认 positive：存量用例全是正向，新建时多数人也只是建正向；
  // 默认值落到 payload 里而不是留给后端补，是为了让「提交了什么」在测试里可断言
  case_type: 'positive' as CaseTypeValue,
  paramsText: '',
  bodyText: '',
  assertions: null as AssertionItem[] | null,
  steps: [createDefaultStep('main')] as CaseStep[],
})

const rules: FormRules = {
  name: [{ required: true, message: '请输入用例名称', trigger: 'blur' }],
  path: [{ required: true, message: '请输入接口路径（以 / 开头）', trigger: 'blur' }],
  operation_id: [{ required: true, message: '请输入 operation_id', trigger: 'blur' }],
}

function resetForm(): void {
  form.name = ''
  form.method = 'GET'
  form.path = ''
  form.operation_id = ''
  form.expected_status = 200
  form.case_type = 'positive'
  form.paramsText = ''
  form.bodyText = ''
  form.assertions = null
  form.steps = [createDefaultStep('main')]
  hadOriginalAssertions.value = false
  assertionsValid.value = true
  caseMode.value = 'single'
  wasMultiStep.value = false
  stepsValid.value = true
  cachedMultiSteps.value = null
}

function openCreate(): void {
  editingId.value = null
  editingHeaders.value = null
  resetForm()
  formRef.value?.clearValidate()
  dialogVisible.value = true
}

function openEdit(row: TestCase): void {
  editingId.value = row.id
  editingHeaders.value = row.headers
  form.name = row.name
  form.method = (row.method as HttpMethod) || 'GET'
  form.path = row.path
  form.operation_id = row.operation_id
  form.expected_status = row.expected_status
  form.case_type = row.case_type
  form.paramsText = row.params ? JSON.stringify(row.params, null, 2) : ''
  form.bodyText = row.body ? JSON.stringify(row.body, null, 2) : ''
  hadOriginalAssertions.value = Boolean(row.assertions?.length)
  form.assertions = row.assertions?.length
    ? (JSON.parse(JSON.stringify(row.assertions)) as AssertionItem[])
    : null
  assertionsValid.value = true
  cachedMultiSteps.value = null
  if (row.steps?.length) {
    caseMode.value = 'multi'
    wasMultiStep.value = true
    form.steps = JSON.parse(JSON.stringify(row.steps)) as CaseStep[]
    stepsValid.value = true
  } else {
    caseMode.value = 'single'
    wasMultiStep.value = false
    form.steps = [createDefaultStep('main')]
  }
  formRef.value?.clearValidate()
  dialogVisible.value = true
}

async function switchCaseMode(nextMode: 'single' | 'multi'): Promise<void> {
  if (nextMode === caseMode.value) return
  if (nextMode === 'multi') {
    if (cachedMultiSteps.value?.length) {
      form.steps = JSON.parse(JSON.stringify(cachedMultiSteps.value)) as CaseStep[]
    } else {
      const seed = createDefaultStep('main')
      seed.name = form.name.trim() || '主请求'
      seed.method = form.method
      seed.path = form.path.trim() || '/'
      seed.operation_id = form.operation_id.trim() || null
      seed.expected_status = form.expected_status
      seed.case_type = form.case_type
      seed.params = tryParseJsonSilent(form.paramsText)
      seed.body = tryParseJsonSilent(form.bodyText)
      seed.assertions = form.assertions ? (JSON.parse(JSON.stringify(form.assertions)) as AssertionItem[]) : null
      form.steps = [seed]
    }
    caseMode.value = 'multi'
    return
  }

  try {
    await ElMessageBox.confirm(
      '切换回单步模式仅带回首个 main 主步骤，其余步骤将在本次弹窗内暂存；保存后多步链路将被清除，是否继续？',
      '切换为单步模式',
      { type: 'warning', confirmButtonText: '确认切换', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  cachedMultiSteps.value = JSON.parse(JSON.stringify(form.steps)) as CaseStep[]
  const firstMain = form.steps.find((s) => s.role === 'main') ?? form.steps[0]
  if (firstMain) {
    form.method = firstMain.method
    form.path = firstMain.path
    form.operation_id = firstMain.operation_id || form.operation_id
    form.expected_status = firstMain.expected_status
    form.case_type = firstMain.case_type
    form.paramsText = firstMain.params ? JSON.stringify(firstMain.params, null, 2) : ''
    form.bodyText = firstMain.body ? JSON.stringify(firstMain.body, null, 2) : ''
    form.assertions = firstMain.assertions
      ? (JSON.parse(JSON.stringify(firstMain.assertions)) as AssertionItem[])
      : null
  }
  caseMode.value = 'single'
}

function tryParseJsonSilent(text: string): Record<string, unknown> | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** 解析可选 JSON 文本字段；非法 JSON 返回 undefined 并提示 */
function tryParseJson(text: string, label: string): Record<string, unknown> | null | undefined {
  const trimmed = text.trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      ElMessage.error(`${label} 必须是 JSON 对象`)
      return undefined
    }
    return parsed as Record<string, unknown>
  } catch {
    ElMessage.error(`${label} 不是合法的 JSON`)
    return undefined
  }
}

async function submitForm(): Promise<void> {
  if (!formRef.value) return
  if (caseMode.value === 'multi') {
    const nameValid = await formRef.value.validateField('name').then(
      () => true,
      () => false,
    )
    if (!nameValid) return
    if (!stepsValid.value) {
      ElMessage.error('步骤定义存在校验错误，请修正后再保存')
      return
    }
    const stepsPayload = (JSON.parse(JSON.stringify(form.steps)) as CaseStep[]).map((s) => ({
      ...s,
      operation_id: s.operation_id?.trim() ? s.operation_id.trim() : null,
    }))
    const firstMain = stepsPayload.find((s) => s.role === 'main')
    // why 不再隐式携带单步遗留的 form.operation_id：避免编辑多步场景修改首主步骤 operation_id 时与旧顶层值冲突 422
    const derivedOpId = firstMain?.operation_id ?? null
    if (!derivedOpId) {
      ElMessage.error('多步场景的首个 main 主步骤必须填写 operation_id')
      return
    }
    saving.value = true
    try {
      if (editingId.value === null) {
        const payload: CaseCreate = {
          name: form.name.trim(),
          steps: stepsPayload,
          operation_id: derivedOpId,
        }
        await createCase(payload)
        ElMessage.success('多步用例已创建（draft）')
      } else {
        const wasActive = rows.value.find((item) => item.id === editingId.value)?.status === 'active'
        const payload: CaseUpdate = {
          name: form.name.trim(),
          steps: stepsPayload,
          operation_id: derivedOpId,
        }
        const updated = await updateCase(editingId.value, payload)
        if (wasActive && updated.status === 'draft') {
          ElMessage.warning('用例已更新，内容变更已降级为 draft，需重新审核激活')
        } else {
          ElMessage.success('用例已更新')
        }
      }
      dialogVisible.value = false
      void loadCases()
    } catch {
      // why：拦截器已提示
    } finally {
      saving.value = false
    }
    return
  }

  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return

  const params = tryParseJson(form.paramsText, 'params')
  const body = tryParseJson(form.bodyText, 'body')
  if (params === undefined || body === undefined) return
  if (!assertionsValid.value) {
    ElMessage.error('assertions 格式存在错误，请修正后再保存')
    return
  }

  if (
    wasMultiStep.value &&
    (hasTemplateSyntax(form.path) ||
      hasTemplateSyntax(params) ||
      hasTemplateSyntax(body) ||
      hasTemplateSyntax(form.assertions))
  ) {
    ElMessage.error('切回单步前请先清理路径、参数、请求体或断言中的 {{var}} 模板')
    return
  }

  const assertions = form.assertions
  saving.value = true
  try {
    if (editingId.value === null) {
      const payload: CaseCreate = {
        name: form.name.trim(),
        method: form.method,
        path: form.path.trim(),
        operation_id: form.operation_id.trim(),
        expected_status: form.expected_status,
        case_type: form.case_type,
        params,
        body,
      }
      if (assertions && assertions.length > 0) payload.assertions = assertions
      await createCase(payload)
      ElMessage.success('用例已创建（draft）')
    } else {
      // why：先记录原状态——仅当后端实际降级为 draft 时才提示重新审核
      const wasActive = rows.value.find((item) => item.id === editingId.value)?.status === 'active'
      const payload: CaseUpdate = {
        name: form.name.trim(),
        method: form.method,
        path: form.path.trim(),
        operation_id: form.operation_id.trim(),
        expected_status: form.expected_status,
        case_type: form.case_type,
        params,
        body,
      }
      if (wasMultiStep.value) payload.steps = null
      if (assertions && assertions.length > 0) {
        payload.assertions = assertions
      } else if (hadOriginalAssertions.value) {
        payload.assertions = []
      }
      const updated = await updateCase(editingId.value, payload)
      if (wasActive && updated.status === 'draft') {
        ElMessage.warning('用例已更新，内容变更已降级为 draft，需重新审核激活')
      } else {
        ElMessage.success('用例已更新')
      }
    }
    dialogVisible.value = false
    void loadCases()
  } catch {
    // why：拦截器已提示
  } finally {
    saving.value = false
  }
}

// ---- 审核确认（防幻觉护栏：仅人工路径可 draft→active） ----
async function onConfirm(row: TestCase): Promise<void> {
  if (row.status !== 'draft') {
    ElMessage.info('仅草稿用例可确认激活')
    return
  }
  try {
    const { value } = await ElMessageBox.prompt('输入审核人（reviewer）', `确认激活用例 #${row.id}`, {
      confirmButtonText: '确认激活',
      cancelButtonText: '取消',
      inputPattern: /\S+/,
      inputErrorMessage: '审核人不能为空',
    })
    await confirmCase(row.id, value.trim())
    ElMessage.success(`用例 #${row.id} 已激活`)
    void loadCases()
  } catch {
    // why：用户取消或后端拒绝，均不打扰
  }
}

async function onArchive(row: TestCase): Promise<void> {
  if (row.status === 'archived') return
  try {
    await ElMessageBox.confirm(`确定归档用例「${row.name}」？归档后不再参与执行。`, '归档确认', {
      type: 'warning',
      confirmButtonText: '归档',
      cancelButtonText: '取消',
    })
    await archiveCase(row.id)
    ElMessage.success(`用例 #${row.id} 已归档`)
    void loadCases()
  } catch {
    // why：取消或拒绝不打扰
  }
}

async function onDelete(row: TestCase): Promise<void> {
  try {
    await ElMessageBox.confirm(`确定删除用例「${row.name}」？删除后不可恢复。`, '删除确认', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
    await deleteCase(row.id)
    ElMessage.success('已删除')
    void loadCases()
  } catch {
    // why：取消不打扰
  }
}

// ---- 批量选择与治理 ----
const selectedRows = ref<TestCase[]>([])
const batchBusy = ref(false)
const batchFailureVisible = ref(false)
const batchFailureSummary = ref<{ action: string; result: BatchCaseResult } | null>(null)

function onSelectionChange(selection: TestCase[]): void {
  selectedRows.value = selection
}

function reportBatchOutcome(actionLabel: string, result: BatchCaseResult): void {
  if (result.failed.length === 0) {
    ElMessage.success(`批量${actionLabel}完成：成功 ${result.succeeded_ids.length} 条`)
    return
  }
  ElMessage.warning(
    `批量${actionLabel}部分完成：成功 ${result.succeeded_ids.length} 条，失败 ${result.failed.length} 条`,
  )
  batchFailureSummary.value = { action: actionLabel, result }
  batchFailureVisible.value = true
}

async function onBatchConfirm(): Promise<void> {
  if (selectedRows.value.length === 0) return
  try {
    const { value } = await ElMessageBox.prompt(
      '输入审核人（reviewer），将逐条过形状与契约校验',
      `批量激活 ${selectedRows.value.length} 条用例`,
      {
        confirmButtonText: '确认激活',
        cancelButtonText: '取消',
        inputPattern: /\S+/,
        inputErrorMessage: '审核人不能为空',
      },
    )
    batchBusy.value = true
    const result = await batchConfirmCases(
      selectedRows.value.map((r) => r.id),
      value.trim(),
    )
    reportBatchOutcome('激活', result)
    void loadCases()
  } catch {
    // why：取消或拦截器提示
  } finally {
    batchBusy.value = false
  }
}

async function onBatchArchive(): Promise<void> {
  if (selectedRows.value.length === 0) return
  try {
    await ElMessageBox.confirm(
      `确定归档选中的 ${selectedRows.value.length} 条用例？`,
      '批量归档确认',
      { type: 'warning', confirmButtonText: '确认归档', cancelButtonText: '取消' },
    )
    batchBusy.value = true
    const result = await batchArchiveCases(selectedRows.value.map((r) => r.id))
    reportBatchOutcome('归档', result)
    void loadCases()
  } catch {
    // why：取消
  } finally {
    batchBusy.value = false
  }
}

async function onBatchDelete(): Promise<void> {
  if (selectedRows.value.length === 0) return
  try {
    await ElMessageBox.confirm(
      `确定删除选中的 ${selectedRows.value.length} 条用例？删除后不可恢复。`,
      '批量删除确认',
      { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消' },
    )
    batchBusy.value = true
    const result = await batchDeleteCases(selectedRows.value.map((r) => r.id))
    reportBatchOutcome('删除', result)
    void loadCases()
  } catch {
    // why：取消
  } finally {
    batchBusy.value = false
  }
}

async function onBatchExecute(): Promise<void> {
  const activeIds = selectedRows.value.filter((r) => r.status === 'active').map((r) => r.id)
  if (activeIds.length === 0) {
    ElMessage.warning('所选用例中没有已激活（active）用例，无法发起执行')
    return
  }
  batchBusy.value = true
  try {
    const task = await createTask({ case_ids: activeIds })
    ElMessage.success(`已提交执行任务 #${task.id}（包含 ${activeIds.length} 条 active 用例）`)
    void router.push({ path: '/tasks', query: { highlight: String(task.id) } })
  } catch {
    // why：拦截器已提示
  } finally {
    batchBusy.value = false
  }
}

onMounted(() => {
  const op = typeof route.query.operation_id === 'string' ? route.query.operation_id.trim() : ''
  const st = typeof route.query.status === 'string' ? route.query.status.trim() : ''
  const kw = typeof route.query.keyword === 'string' ? route.query.keyword.trim() : ''
  if (op) filter.operation_id = op
  if (st === 'draft' || st === 'active' || st === 'archived') filter.status = st
  if (kw) filter.keyword = kw
  void loadCases()
})
</script>

<template>
  <div class="page">
    <header class="page__header">
      <div>
        <h1 class="page__title">用例管理</h1>
        <p class="page__desc">AI 生成与手工用例的 CRUD；草稿需人工审核后置为 active 才可执行</p>
      </div>
      <el-button type="primary" :icon="Plus" @click="openCreate">新建用例</el-button>
    </header>

    <section class="panel filters">
      <el-select v-model="filter.status" placeholder="状态" clearable class="filters__item" @change="onSearch">
        <el-option v-for="opt in STATUS_OPTIONS" :key="opt.value" :label="opt.label" :value="opt.value" />
      </el-select>
      <el-select v-model="filter.method" placeholder="方法" clearable class="filters__item" @change="onSearch">
        <el-option v-for="m in METHOD_OPTIONS" :key="m" :label="m" :value="m" />
      </el-select>
      <el-input
        v-model="filter.operation_id"
        placeholder="精确过滤 operation_id"
        clearable
        class="filters__op"
        @keyup.enter="onSearch"
        @clear="onSearch"
      />
      <el-input
        v-model="filter.keyword"
        placeholder="搜索名称 / 路径 / operation_id"
        clearable
        class="filters__keyword"
        @keyup.enter="onSearch"
        @clear="onSearch"
      />
      <el-button type="primary" plain @click="onSearch">查询</el-button>
      <el-button :icon="Refresh" @click="onReset">重置</el-button>
    </section>

    <section v-if="selectedRows.length > 0" class="panel batch-bar">
      <span class="batch-bar__count">已选 <strong>{{ selectedRows.length }}</strong> 条用例</span>
      <div class="batch-bar__actions">
        <el-button size="small" type="primary" :loading="batchBusy" @click="onBatchConfirm">
          批量激活
        </el-button>
        <el-button size="small" :loading="batchBusy" @click="onBatchArchive">批量归档</el-button>
        <el-button size="small" type="success" plain :loading="batchBusy" @click="onBatchExecute">
          发起执行任务
        </el-button>
        <el-button size="small" type="danger" plain :loading="batchBusy" @click="onBatchDelete">
          批量删除
        </el-button>
      </div>
    </section>

    <section class="panel">
      <el-table v-loading="loading" :data="rows" stripe @selection-change="onSelectionChange">
        <el-table-column type="selection" width="46" />
        <el-table-column label="ID" width="64">
          <template #default="{ row }">
            <span class="mono num">#{{ row.id }}</span>
          </template>
        </el-table-column>
        <el-table-column label="名称" min-width="180">
          <template #default="{ row }">
            <div class="cell-name">
              <span>{{ row.name }}</span>
              <el-tag v-if="row.steps?.length" size="small" type="warning" effect="plain" style="margin-left: 6px">
                多步 · {{ row.steps.length }}步
              </el-tag>
            </div>
            <div class="cell-sub mono" :title="row.operation_id">{{ truncate(row.operation_id, 26) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="方法" width="86">
          <template #default="{ row }">
            <span class="method-chip" :class="`method-chip--${row.method}`">{{ row.method }}</span>
          </template>
        </el-table-column>
        <el-table-column label="路径" min-width="140">
          <template #default="{ row }">
            <span class="mono cell-path" :title="row.path">{{ truncate(row.path, 30) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="期望" width="70" align="center">
          <template #default="{ row }">
            <span class="num">{{ row.expected_status }}</span>
          </template>
        </el-table-column>
        <el-table-column label="类型" width="104">
          <template #default="{ row }">
            <!-- why：反向用例的「期望被拒」必须一眼可见，否则审核人会把设计好的 401/404 当脏数据改掉 -->
            <el-tag :type="caseTypeTag(row.case_type)" size="small" effect="light">
              {{ caseTypeLabel(row.case_type) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="来源" width="100">
          <template #default="{ row }">
            <span class="source-chip" :class="row.source === 'ai' ? 'source-chip--ai' : row.source === 'swagger' ? 'source-chip--swagger' : ''">
              {{ SOURCE_LABEL[row.source] ?? row.source }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="信任度" width="76" align="center">
          <template #default="{ row }">
            <!-- why：分数必须可追问到原因，否则它只是个数字；有扣分时给 tooltip 展开明细 -->
            <el-tooltip v-if="row.quality_flags?.length" placement="top" :show-after="200">
              <template #content>
                <div class="quality-tip">
                  <div class="quality-tip__title">扣分原因（共 -{{ 100 - row.trust_score }} 分）</div>
                  <div v-for="(flag, i) in row.quality_flags" :key="i" class="quality-tip__row">
                    <span>-{{ flag.penalty }}</span>
                    <span>{{ flag.reason }}</span>
                  </div>
                </div>
              </template>
              <span class="num trust is-scored">{{ row.trust_score }}</span>
            </el-tooltip>
            <span v-else class="num">{{ row.trust_score }}</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="92">
          <template #default="{ row }">
            <StatusTag :status="row.status" />
          </template>
        </el-table-column>
        <el-table-column label="更新时间" width="128">
          <template #default="{ row }">
            <span class="mono num">{{ formatTime(row.updated_at) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="240" fixed="right">
          <template #default="{ row }">
            <el-tooltip :disabled="row.status === 'draft'" content="仅草稿可激活">
              <span>
                <el-button
                  link
                  type="primary"
                  :disabled="row.status !== 'draft'"
                  @click="onConfirm(row)"
                >
                  确认
                </el-button>
              </span>
            </el-tooltip>
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-button
              link
              type="warning"
              :disabled="row.status === 'archived'"
              @click="onArchive(row)"
            >
              归档
            </el-button>
            <el-button link type="danger" @click="onDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="pager">
        <el-pagination
          :current-page="filter.page"
          :page-size="filter.page_size"
          :total="total"
          :page-sizes="[10, 20, 50, 100]"
          layout="total, sizes, prev, pager, next"
          @current-change="onPageChange"
          @size-change="onSizeChange"
        />
      </div>
    </section>

    <!-- 新建 / 编辑弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="editingId === null ? '新建用例' : `编辑用例 #${editingId}`"
      width="840px"
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="110px">
        <el-form-item label="用例模式">
          <div style="display: flex; gap: 8px; align-items: center">
            <el-button size="small" :type="caseMode === 'single' ? 'primary' : 'default'" plain @click="switchCaseMode('single')">
              单步用例
            </el-button>
            <el-button size="small" :type="caseMode === 'multi' ? 'primary' : 'default'" plain @click="switchCaseMode('multi')">
              多步场景
            </el-button>
          </div>
        </el-form-item>
        <el-form-item label="用例名称" prop="name">
          <el-input v-model="form.name" placeholder="如 booking-tickets" maxlength="255" />
        </el-form-item>
        <template v-if="caseMode === 'single'">
          <el-form-item label="方法" prop="method">
            <el-select v-model="form.method" style="width: 100%">
              <el-option v-for="m in METHOD_OPTIONS" :key="m" :label="m" :value="m" />
            </el-select>
          </el-form-item>
          <el-form-item label="接口路径" prop="path">
            <el-input v-model="form.path" placeholder="以 / 开头，如 /tickets" maxlength="1024" />
          </el-form-item>
          <el-form-item label="operation_id" prop="operation_id">
            <el-input v-model="form.operation_id" placeholder="血缘映射唯一标识，如 booking_tickets" maxlength="255" />
          </el-form-item>
          <el-form-item label="期望状态码">
            <el-input-number v-model="form.expected_status" :min="100" :max="599" />
          </el-form-item>
          <el-form-item label="前置条件" prop="case_type">
            <el-select v-model="form.case_type" style="width: 100%">
              <el-option v-for="opt in CASE_TYPE_OPTIONS" :key="opt.value" :label="opt.label" :value="opt.value" />
            </el-select>
          </el-form-item>
          <el-form-item label="params (JSON)">
            <el-input v-model="form.paramsText" type="textarea" :rows="3" placeholder='{"key": "value"}' class="mono" />
          </el-form-item>
          <!-- why 只读展示：headers 由后端白名单校验（一个鉴权头 + 占位符值），
               前端不给编辑入口，避免「把真实密钥填进用例」成为一次误操作 -->
          <el-form-item v-if="headersText" label="鉴权头">
            <pre class="headers-pre mono">{{ headersText }}</pre>
          </el-form-item>
          <el-form-item label="body (JSON)">
            <el-input v-model="form.bodyText" type="textarea" :rows="3" placeholder='{"field": "value"}' class="mono" />
          </el-form-item>
          <el-form-item label="响应断言">
            <AssertionEditor
              v-model="form.assertions"
              @validity-change="(valid) => (assertionsValid = valid)"
            />
          </el-form-item>
        </template>
      </el-form>
      <!-- why 脱离 el-form-item 包裹：StepEditor 内含多个嵌套输入框，塞进单个 ElFormItem 会触发 Element Plus 校验递归更新 -->
      <div v-if="caseMode === 'multi'" class="multi-step-field">
        <div class="multi-step-field__label">多步编排</div>
        <div class="multi-step-field__body">
          <StepEditor
            v-model="form.steps"
            @validity-change="(valid) => (stepsValid = valid)"
          />
        </div>
      </div>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submitForm">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="batchFailureVisible" title="批量操作部分失败明细" width="560px">
      <div v-if="batchFailureSummary" class="batch-fail-list">
        <p class="batch-fail-list__summary">
          批量{{ batchFailureSummary.action }}：成功
          {{ batchFailureSummary.result.succeeded_ids.length }} 条，失败
          {{ batchFailureSummary.result.failed.length }} 条：
        </p>
        <div
          v-for="item in batchFailureSummary.result.failed"
          :key="item.case_id"
          class="batch-fail-list__row"
        >
          <span class="mono">#{{ item.case_id }}</span>
          <span class="mono batch-fail-list__code">{{ item.code }}</span>
          <span>{{ item.detail }}</span>
        </div>
      </div>
      <template #footer>
        <el-button type="primary" @click="batchFailureVisible = false">知道了</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped lang="scss">
.filters {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.filters__item {
  width: 130px;
}

.filters__op {
  width: 190px;
}

.filters__keyword {
  width: 240px;
}

.batch-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.batch-bar__count {
  font-size: 13px;
  color: var(--tp-ink-700);
}

.batch-bar__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.batch-fail-list__summary {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--tp-ink-700);
}

.batch-fail-list__row {
  display: grid;
  grid-template-columns: 56px 170px 1fr;
  gap: 8px;
  padding: 6px 0;
  border-top: 1px solid var(--tp-line);
  font-size: 12.5px;
}

.batch-fail-list__code {
  color: var(--tp-failed);
}

.cell-name {
  font-weight: 500;
  color: var(--tp-ink-900);
}

.cell-sub {
  font-size: 12px;
  color: var(--tp-ink-400);
}

.cell-path {
  font-size: 12.5px;
  color: var(--tp-ink-500);
}

.pager {
  display: flex;
  justify-content: flex-end;
  padding: 14px 16px;
}

/* 只读取值区：保留换行与等宽，让「一个鉴权头 + 占位符」原样可读 */
.headers-pre {
  margin: 0;
  width: 100%;
  padding: 6px 10px;
  background: var(--tp-pending-soft);
  border: 1px solid var(--tp-line);
  border-radius: 6px;
  color: var(--tp-ink-500);
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}

/* 有扣分原因的分数给出可交互视觉线索，否则用户不会想到去 hover */
.num.trust.is-scored {
  cursor: help;
  border-bottom: 1px dashed var(--tp-pending);
}

.quality-tip {
  max-width: 320px;
  line-height: 1.6;
}

.quality-tip__title {
  font-weight: 600;
  margin-bottom: 4px;
}

.quality-tip__row {
  display: flex;
  gap: 8px;

  span:first-child {
    flex-shrink: 0;
    color: var(--tp-failed);
  }
}

.multi-step-field {
  display: flex;
  align-items: flex-start;
  margin-bottom: 18px;
}

.multi-step-field__label {
  width: 110px;
  padding-right: 12px;
  text-align: right;
  font-size: 14px;
  line-height: 32px;
  color: var(--el-text-color-regular);
  flex-shrink: 0;
  box-sizing: border-box;
}

.multi-step-field__body {
  flex: 1;
  min-width: 0;
}
</style>
