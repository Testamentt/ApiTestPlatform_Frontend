// 本项目编码格式：UTF-8（无 BOM）。
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
// why 从 `vite` 而不是 `vitest/config` 取 loadEnv：后者只转出 defineConfig/defineWorkspace 等，
// 不 re-export loadEnv（实测构建期报 "does not provide an export named 'loadEnv'"）。
// 两者底层是同一份 Vite 实现，混用不会有版本错配问题。
import { loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

// why：dev 走 Vite 代理把 /api、/docs 与 /openapi.json 转发到后端。后端 CORS 白名单默认为空（不发 CORS 头），
// 同源代理规避跨域。报告不再走 /static（后端已摘除无鉴权静态面），
// 改为带 Authorization 取 /api/v1/tasks/{id}/report 后本地 blob 打开。
export default defineConfig(({ command, mode }) => {
  // why 构建期断言而不是 CI 里 grep dist：`import.meta.env.*` 会被 Vite 静态替换成字面量，
  // 一旦 .env 里配了 VITE_API_TOKEN，token 就成了 bundle 里的可用凭证——任何能打开页面的人
  // 都能提取它调通全部业务接口。grep 产物无法区分「凭证赋值」与「UI 提示文案里提到该字符串」
  // （本仓 AppLayout / dashboard 的说明文字就写着同一个串），所以必须在源头拦：
  // 只要构建期看到这个变量就直接失败，让「写进 .env」这件事无法悄悄生效。
  if (command === 'build' || mode === 'production') {
    const envDir = fileURLToPath(new URL('.', import.meta.url))
    const env = loadEnv(mode, envDir, 'VITE_')
    if (env.VITE_API_TOKEN) {
      throw new Error(
        '检测到 VITE_API_TOKEN 被注入构建。token 只允许运行时输入（顶栏「令牌」），' +
          '不能经构建期 env 打包——凭证会随 JS 分发给所有访客。请从 .env 移除该项。',
      )
    }
  }

  return {
    plugins: [vue()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true },
        '/docs': { target: 'http://127.0.0.1:8000', changeOrigin: true },
        '/openapi.json': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      },
    },
    build: {
      rollupOptions: {
        output: {
          // why：Element Plus 全量引入体积大，拆独立 chunk 走浏览器并行加载
          manualChunks: {
            'element-plus': ['element-plus', '@element-plus/icons-vue'],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      coverage: {
        provider: 'v8',
        reporter: ['text', 'json-summary', 'json', 'lcov'],
        reportsDirectory: './coverage',
        // why 只统计 src 下的业务代码：scripts/ 是构建期 node 脚本（跑在 Node 而非 jsdom），
        // 纳入后会让门槛失真且无意义——它不该由组件测试覆盖。
        include: ['src/**/*.{ts,vue}'],
        // why 排除纯装配文件：它们只是「把已测模块接起来」（createApp/mount/类型声明），
        // 测试它们等于测试 Vue 运行时。把这类文件留在分母里只会稀释真实覆盖信号，
        // 逼着人为了数字去写无意义的挂载断言。
        exclude: [
          'src/main.ts',
          'src/App.vue',
          'src/env.d.ts',
          'src/types/**',
          'src/test/**',
          'src/**/__tests__/**',
        ],
        // why 阈值按实测下浮设定，而不是拍脑袋定 80：
        // 这个仓库此前完全没有覆盖率门禁（0 阈值），一步跳到 80 只会让门禁长期红着被忽略——
        // 那比没有门禁更糟（会训练人无视红灯）。补齐 dashboard / generate 两页测试后基线为
        // 73.31%（此前 48.37%，两页零覆盖），先设 70% 锁住「不许倒退」，随补测试继续上调。
        // functions 偏低（52.84%）是因为 .vue 里的模板分支函数难以在 jsdom 全量触达，
        // 故单独设 50 而不是跟着 lines 走——一刀切会把有意义的分层信号抹平。
        // Batch A 补齐前端短板后实测 Lines ≥ 88%、Funcs ≥ 68%，同步抬升硬门禁锁住不倒退。
        thresholds: {
          lines: 80,
          statements: 80,
          functions: 60,
        },
      },
    },
  }
})
