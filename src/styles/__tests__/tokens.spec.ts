// 本项目编码格式：UTF-8（无 BOM）。
/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// why：设计变量在全局样式表集中定义，组件内写错变量名会被浏览器静默忽略，用单测拦截未定义 token
const SRC_DIR =
  typeof __dirname === 'string'
    ? resolve(__dirname, '../..')
    : resolve(fileURLToPath(new URL('../..', import.meta.url).href))
const TOKENS_FILE = join(SRC_DIR, 'styles', 'index.scss')

function stripCssComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function collectDefinedTokens(scss: string): Set<string> {
  const cleaned = stripCssComments(scss)
  const defined = new Set<string>()
  for (const match of cleaned.matchAll(/(--tp-[a-z0-9-]+)\s*:/g)) {
    defined.add(match[1])
  }
  return defined
}

function walkStyleFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkStyleFiles(fullPath))
    } else if (entry.name.endsWith('.vue') || entry.name.endsWith('.scss')) {
      files.push(fullPath)
    }
  }
  return files
}

describe('设计系统 CSS 变量守卫', () => {
  it('所有无 fallback 的 var(--tp-*) 引用均在 src/styles/index.scss 中定义', () => {
    const tokensScss = readFileSync(TOKENS_FILE, 'utf-8')
    const definedTokens = collectDefinedTokens(tokensScss)
    expect(definedTokens.size).toBeGreaterThan(0)

    const files = walkStyleFiles(SRC_DIR)
    expect(files.length).toBeGreaterThan(0)

    const undefinedRefs: string[] = []
    for (const filePath of files) {
      const cleaned = stripCssComments(readFileSync(filePath, 'utf-8'))
      for (const match of cleaned.matchAll(/var\(\s*(--tp-[a-z0-9-]+)\s*(,)?/g)) {
        const token = match[1]
        const hasFallback = Boolean(match[2])
        if (!hasFallback && !definedTokens.has(token)) {
          undefinedRefs.push(`${relative(SRC_DIR, filePath)}: ${token}`)
        }
      }
    }

    expect(undefinedRefs).toEqual([])
  })
})
