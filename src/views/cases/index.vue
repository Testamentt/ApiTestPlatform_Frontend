<!-- 本项目编码格式：UTF-8（无 BOM）。 -->
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import { confirmCase, createCase, deleteCase, listCases, updateCase } from '@/api/cases'
import StatusTag from '@/components/common/StatusTag.vue'
import { formatTime, truncate } from '@/utils/format'
import type {
  CaseCreate,
  CaseStatus,
  CaseTypeValue,
  CaseUpdate,
  HttpMethod,
  ListCasesParams,
  TestCase,
} from '@/types'

// ---- 查询过滤 ----
const filter = reactive<{ page: number; page_size: number; status: '' | CaseStatus; method: '' | HttpMethod; keyword: string }>({
  page: 1,
  page_size: 20,
  status: '',
  method: '',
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

async function loadCases(): Promise<void> {
  loading.value = true
  try {
    const query: ListCasesParams = { page: filter.page, page_size: filter.page_size }
    if (filter.status) query.status = filter.status
    if (filter.method) query.method = filter.method
    if (filter.keyword.trim()) query.keyword = filter.keyword.trim()
    const page = await listCases(query)
    rows.value = page.items
    total.value = page.total
  } catch {
    // why：错误已由拦截器统一提示
  } finally {
    loading.value = false
  }
}

function onSearch(): void {
  filter.page = 1
  void loadCases()
}

function onReset(): void {
  filter.status = ''
  filter.method = ''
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
}

function openCreate(): void {
  editingId.value = null
  editingHeaders.value = null
  resetForm()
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
  dialogVisible.value = true
}

/** 解析可选 JSON 文本字段；非法 JSON 返回 null 并提示 */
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
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return

  const params = tryParseJson(form.paramsText, 'params')
  const body = tryParseJson(form.bodyText, 'body')
  if (params === undefined || body === undefined) return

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
      await createCase(payload)
      ElMessage.success('用例已创建（draft）')
    } else {
      // why：先记录原状态——active 用例被语义闸降级时要给出准确反馈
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
      await updateCase(editingId.value, payload)
      // why：后端语义闸——active 用例内容一变即降级 draft 重新审核，
      // 界面必须如实告知，否则用户以为还在执行池里
      if (wasActive) {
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

onMounted(() => void loadCases())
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

    <section class="panel">
      <el-table v-loading="loading" :data="rows" stripe>
        <el-table-column label="ID" width="64">
          <template #default="{ row }">
            <span class="mono num">#{{ row.id }}</span>
          </template>
        </el-table-column>
        <el-table-column label="名称" min-width="180">
          <template #default="{ row }">
            <div class="cell-name">{{ row.name }}</div>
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
        <el-table-column label="操作" width="196" fixed="right">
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
    <el-dialog v-model="dialogVisible" :title="editingId === null ? '新建用例' : `编辑用例 #${editingId}`" width="560px">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="110px">
        <el-form-item label="用例名称" prop="name">
          <el-input v-model="form.name" placeholder="如 booking-tickets" maxlength="255" />
        </el-form-item>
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
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submitForm">保存</el-button>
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

.filters__keyword {
  width: 260px;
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
</style>
