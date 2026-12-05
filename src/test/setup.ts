// 本项目编码格式：UTF-8（无 BOM）。
// vitest 全局环境准备。why：jsdom 已提供 localStorage/document；
// 每个用例前清空 localStorage，避免跨用例串扰（user store 的初始 token 读 localStorage，
// 不清空会让"空 token"断言误失败）。
import { afterEach, beforeEach } from 'vitest'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  localStorage.clear()
})
