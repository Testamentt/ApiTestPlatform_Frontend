<!-- 本项目编码格式：UTF-8（无 BOM）。 -->
<div align="center">
  <h1>智能化接口测试效能平台 · 前端</h1>

  <p>
    <a href="https://github.com/Testamentt/ApiTestPlatform_Frontend/actions/workflows/ci.yml"><img src="https://github.com/Testamentt/ApiTestPlatform_Frontend/actions/workflows/ci.yml/badge.svg" alt="Frontend CI"></a>
    <img src="https://img.shields.io/badge/Vue-3.5-42B883?style=flat-square&logo=vuedotjs&logoColor=white" alt="Vue 3">
    <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
    <img src="https://img.shields.io/badge/Element%20Plus-2.9-409EFF?style=flat-square&logo=element&logoColor=white" alt="Element Plus">
    <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite">
    <img src="https://img.shields.io/badge/Vitest-3-729B1B?style=flat-square&logo=vitest&logoColor=white" alt="Vitest">
    <img src="https://img.shields.io/badge/pnpm-10-F69220?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm">
  </p>

  <p>接口测试平台五页管理界面：仪表盘、用例管理、AI 生成、变更影响与任务执行，与后端 Bearer 鉴权和异步任务契约对齐。</p>
</div>

> 定位：前端仓库唯一入口，覆盖页面功能、技术栈、启动与门禁、容器化部署及与后端的接口契约。
> 事实源：`package.json`、`src/`、`vite.config.ts`、`Dockerfile`、`deploy/nginx.conf` ｜ 最后核对：2027-01-02

## 1. 项目概览

Vue 3 + TypeScript + Vite + Element Plus + Pinia 构建的接口测试平台前端（独立 git 仓库），承接后端「导入解析 → AI 生成草稿 → 人工审核 → 异步执行 → 报告查看」的可视化操作。配套后端仓库：[ApiTestPlatform_Backend](https://github.com/Testamentt/ApiTestPlatform_Backend)。

## 2. 页面与核心能力

| 路由 | 页面 | 主要能力 |
| :--- | :--- | :--- |
| `/dashboard` | 仪表盘 | 用例流水线信号轨（草稿 → 激活 → 任务总数 → 成功任务）、最近 5 条任务、任务状态分布、共享 `/health`（含 `worker` 与 `queue_depth`）探针与空态令牌配置 |
| `/cases` | 用例管理 | 分页与精确 `operation_id` 筛选、单条 CRUD/归档与批量激活/归档/删除/发起任务、人工审核 `confirm`（`draft` → `active`）、单步用例 / 多步场景切换与切回防误删拦截、`StepEditor` 多步编排（`setup` / `main` / `teardown` 1–10 步顺序、变量提取与前向 `{{var}}` 作用域校验）、可视化断言编辑器 `AssertionEditor`（支持 `availableVars` 变量快捷插入、表单/JSON 双模式与 `status_code` / `elapsed_ms` / `header.<Name>` / `$` / JSON 点路径及 10 种操作符）；支持 `case_type` 四态与步骤级 `headers` |
| `/generate` | AI 生成 | 粘贴或上传 JSON/YAML（前端预检 2 MB 与 `paths`）、定向/全量/智能触发异步生成（支持从影响页携带未覆盖接口预填）；轮询展示分级结果提示（`timed_out` / `partial` / `failed_operations` / `rejected_cases` / `redacted`）、展开明细与草稿快捷激活 |
| `/impact` | 变更影响 | 上传或粘贴新版 OpenAPI 对比基线版本、展示破坏性变更原因与受影响用例、一键回归与跳转定位任务、孤儿用例映射迁移（支持多步用例按 `(case_id, old_operation_id)` 逐步重绑与快捷归档，重绑后落草稿）、生成 AI 修复建议、`FixPatchPanel` 结构化 AI 自愈补丁（勾选单步受影响用例生成补丁、双栏 Diff 对比变更字段与校验结果、`update_to_draft` / `clone_as_draft` 批量应用并跳转 `/cases?status=draft` 复核）、查看未覆盖接口并浏览 OpenAPI 版本库与接口清单 |
| `/tasks` | 任务执行 | 勾选 `active` 用例（支持 `force` 重跑开关）提交异步任务、列表轮询与结果抽屉实时同步（区分 JUnit `用例耗时` 与 HTTP `请求耗时`、按 `[ROLE] 步骤 #N · 名称` 徽标展示脱敏快照、识别 `trace_truncated` 裁剪提示条与清理 `warnings`）、`sandbox=""` `iframe srcdoc` 报告预览（含失败任务诊断报告）与带鉴权 Blob 导出 JSON/JUnit XML；支持 `pending`/`running` 取消、`failed` 重试、`success` 一键重跑与高亮定位 |

关键工程治理：

- **凭证隔离**：令牌仅支持运行时在界面输入并存于 `localStorage`（输入自动剥离可选 `Bearer ` 前缀并校验可见 ASCII 字符，防止非 ASCII/零宽字符引发请求头异常）。`vite.config.ts` 在生产构建期显式断言拦截 `VITE_API_TOKEN`，避免凭证被静态打入 `dist/` 产物。
- **轮询与共享健康治理**：`src/stores/health.ts` 按 Pinia 实例隔离定时器、在后台暂停并切回刷新（支持 `worker="busy"` 运行态展示）；`src/utils/polling.ts` 封装列表/生成任务退避策略（基准 2 s、页面不可见时暂停且不计入会话时长、连续失败指数退避、连续 5 次停止、单会话上限 30 min）。
- **质量门禁**：共 24 个测试文件、176 个单测（Vitest + `@vue/test-utils` + jsdom）；覆盖率门槛由 `vite.config.ts` 强制（lines / statements ≥ 80%，functions ≥ 60%，实测 lines 90.16% / funcs 68.87%）；CI 串联执行编码检查、JUnit 报告产出、覆盖率校验与 `vue-tsc` 构建。

## 3. 技术栈

| 类别 | 选型 | 版本 |
| :--- | :--- | :--- |
| 框架 | Vue 3 | `^3.5.13` |
| 语言与类型检查 | TypeScript + `vue-tsc` | `~5.8.2` / `^2.2.10` |
| 构建工具 | Vite | `^6.2.4` |
| 组件库 | Element Plus + Icons | `^2.9.7` / `^2.3.2` |
| 状态与路由 | Pinia + Vue Router | `^3.0.2` / `^4.5.0` |
| 网络与解析 | Axios + `js-yaml` | `^1.8.4` / `^4.1.0` |
| 单元测试 | Vitest + `@vue/test-utils` + jsdom | `^3.1.1` |
| 包管理 | pnpm | `pnpm@10.6.5` |

## 4. 快速启动与命令

```bash
pnpm install
pnpm dev               # 本地开发 http://localhost:5173（/api、/docs 代理到后端 8000）
pnpm run check:encoding # 编码门禁（UTF-8 无 BOM + 首行声明 + 无乱码）
pnpm test              # 运行 24 文件 / 176 条单元测试
pnpm run test:ci       # CI 同款：额外生成 reports/junit.xml
pnpm run test:coverage # 覆盖率门槛校验（80% lines/statements，60% functions）
pnpm build             # vue-tsc 类型检查 + tsconfig.node 校验 + vite 生产构建（拦截 VITE_API_TOKEN）
```

运行前提：

- 先启动后端服务（默认 `http://127.0.0.1:8000`）；开发态通过 Vite 同源代理访问 `/api` 与 `/docs`，不依赖后端 CORS 配置。
- 首次进入界面后，在顶栏「令牌」或仪表盘空态输入后端访问令牌（本地开发默认 `testplatform-dev-token`）。
- 后端默认被测系统为票多星 `bookingAPI`（`http://127.0.0.1:8088/api`），离线可使用后端仓库的 `scripts/mock_target.py`（`http://127.0.0.1:9999/api`）。

## 5. 容器化部署

前端容器编排挂载在后端仓库 `docker-compose.yml` 的 `frontend` profile 下，本仓库提供 `Dockerfile`、`.dockerignore` 与 `deploy/nginx.conf`：

- **`Dockerfile`**：两阶段构建——`node:22-alpine` 经 corepack 启用 `pnpm@10.6.5`，先装锁文件依赖再执行 `pnpm build`；产物复制进 `nginx:1.27-alpine` 对外暴露 80 端口。构建期保持 `VITE_API_BASE` 默认相对路径 `/api/v1`，不固化后端地址。
- **`deploy/nginx.conf`**：静态托管 `dist/`，配置 SPA 回退（`try_files $uri $uri/ /index.html`）、`/assets/` 长缓存（`1y` + `immutable`）、`/api/` 反代至 `http://api:8000`（`proxy_read_timeout 600s`），并同源转发 `/docs`、`/openapi.json`、`/health`；通过 `resolver 127.0.0.11 valid=10s ipv6=off` 与变量 `$api_upstream` 避免后端容器重建换 IP 后返回 502。

启动与停止（要求 `backend/` 与 `frontend/` 位于同一父目录）：

```bash
cd ../backend
docker compose --profile frontend up --build
# 浏览器访问 http://127.0.0.1:8080，首次打开在顶栏输入后端访问令牌
docker compose --profile frontend down
```

## 6. 目录结构

```text
frontend/
├── src/
│   ├── api/                 # axios 封装（令牌注入、响应解包、错误分类）与模块接口
│   ├── components/cases/    # AssertionEditor（表单 / JSON 双模式断言编辑器）与 StepEditor（多步场景编辑器）
│   ├── components/common/   # AppLayout（侧栏、顶栏、健康指示、令牌配置）与 StatusTag
│   ├── components/impact/   # FixPatchPanel（AI 自愈补丁生成、双栏 Diff 对比与安全应用）
│   ├── router/              # 路由表与 authGuard（/dashboard 免令牌，其余四页需令牌）
│   ├── stores/              # Pinia user / health store
│   ├── styles/              # 主题设计 token（冷纸白底 #f5f7fa / 墨蓝侧栏 #141b2b / 铜色强调 #e0652f）
│   ├── types/               # 对齐后端 Pydantic schema 的类型定义
│   ├── utils/               # assertions.ts / steps.ts / polling.ts / format.ts
│   ├── views/               # dashboard / cases / generate / impact / tasks 五页
│   └── test/                # vitest 全局 setup（单测位于 src/**/__tests__/，24 文件 176 用例）
├── scripts/
│   └── check-encoding.mjs   # UTF-8 编码与首行声明门禁脚本
├── deploy/nginx.conf        # 容器静态托管与同源反代配置
├── Dockerfile               # Node 构建 → nginx 托管两阶段镜像
└── vite.config.ts           # 代理、覆盖率门槛与构建期凭证拦截断言
```

## 7. 与后端的接口契约

- 业务接口统一采用 `{code, message, data}` 响应与 `{items, total, page, page_size}` 分页，Header 携带 `Authorization: Bearer <token>`；`/api/v1/health` 免鉴权并返回裸对象。
- 任务执行与 AI 生成接口返回 202，前端依据 `data.id` 轮询至终态；生成页在遇到 401/403 时立即停表，网络异常连续 5 次停止并支持手动恢复。
- 报告接口为带鉴权的 `/api/v1/tasks/{task_id}/report?format=html|json|junit`（默认 `html`），前端通过 axios 携带令牌拉取后分别用于 `sandbox=""` `srcdoc` 预览或 `Blob` + `URL.revokeObjectURL` 下载。

## 8. 常见问题

| 现象 | 处理方式 |
| :--- | :--- |
| 接口返回 401 / 403 | 在顶栏「令牌」输入有效后端令牌（本地开发默认 `testplatform-dev-token`）；不要写入 `.env` 的 `VITE_API_TOKEN` |
| 本地页面空白或请求失败 | 先启动后端 `uvicorn app.main:app --port 8000`，确认 Vite 代理目标端口一致 |
| `pnpm install` 报版本不匹配 | 项目通过 `packageManager` 锁定 `pnpm@10.6.5`，先执行 `corepack enable` |
| 容器部署刷新子路由返回 404 | 确认 nginx 使用了仓库内的 `deploy/nginx.conf`（含 `try_files $uri $uri/ /index.html`） |
| 容器内页面可开但接口 502 | `nginx.conf` 反代目标是 compose 网络内的 `api:8000`，需与后端 compose 同网启动 |

## 9. 许可与相关文档

- 开源许可：MIT，见 [LICENSE](LICENSE)。
- 后端仓库入口：[ApiTestPlatform_Backend](https://github.com/Testamentt/ApiTestPlatform_Backend)
- 后端接口契约：[docs/api.md](https://github.com/Testamentt/ApiTestPlatform_Backend/blob/master/docs/api.md)
- 容器编排文件：[docker-compose.yml](https://github.com/Testamentt/ApiTestPlatform_Backend/blob/master/docker-compose.yml)
- 后端流水线定义：[Jenkinsfile](https://github.com/Testamentt/ApiTestPlatform_Backend/blob/master/Jenkinsfile)
