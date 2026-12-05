// 本项目编码格式：UTF-8（无 BOM）。
/// <reference types="vite/client" />

// why：side-effect CSS 导入（element-plus/dist/index.css、styles/index.scss）
// 在 vue-tsc --noEmit 下需要通配模块声明，否则报 "cannot find module"。
declare module '*.css'
declare module '*.scss'

// 自定义 Vite 环境变量类型（与 .env.example 保持一致）
// why 没有 VITE_API_TOKEN：token 只允许运行时输入，不能经构建期 env 注入——
// `import.meta.env.*` 会被静态替换成字面量并写进 dist 的 JS，等于把凭证发给每个访客。
interface ImportMetaEnv {
  readonly VITE_API_BASE: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
