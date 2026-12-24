/**
 * 出站护栏 src/host/guard.js 的纯函数单元测试。
 * 断言全部按「当前实现的真实行为」写，不按文档注释里的意图写。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { sanitizeReply, normalizeMarkdown } from '../src/host/guard.js'

test('sanitizeReply：代码围栏标记被去掉、围栏内文字保留', () => {
  const result = sanitizeReply('看这段：\n```js\nconst a = 1\n```')
  assert.ok(result.text.includes('const a = 1'), `围栏内文字应保留，实际 ${JSON.stringify(result.text)}`)
  assert.ok(!result.text.includes('```'), '围栏标记应被去掉')
  assert.equal(result.changed, true)
  assert.deepEqual(result.hits, ['code-block'])
})

test('sanitizeReply：行内反引号被去掉但内容保留', () => {
  const result = sanitizeReply('用 `npm test` 跑一下')
  assert.equal(result.text, '用 npm test 跑一下')
  assert.deepEqual(result.hits, ['inline-code'])
})

test('sanitizeReply：stripCodeBlocks=false 时围栏原样保留', () => {
  const raw = '```js\nconst a = 1\n```'
  const result = sanitizeReply(raw, { stripCodeBlocks: false })
  assert.equal(result.text, raw)
  assert.equal(result.changed, false)
})

test('sanitizeReply：POSIX 绝对路径被抹成 [路径]', () => {
  const result = sanitizeReply('见 /Users/zhangsan/project/secret.js 这个文件')
  assert.equal(result.text, '见 [路径] 这个文件')
  assert.deepEqual(result.hits, ['path'])
})

test('sanitizeReply：Windows 绝对路径被抹成 [路径]', () => {
  const result = sanitizeReply('路径 C:\\Users\\a\\b 里的东西')
  assert.equal(result.text, '路径 [路径] 里的东西')
  assert.ok(result.hits.includes('path'))
})

test('sanitizeReply：10/192.168/172.16-31 三段内网 IP 都被抹掉', () => {
  const result = sanitizeReply('内网 10.1.2.3 和 192.168.1.5 和 172.20.3.4')
  assert.equal(result.text, '内网 [内网地址] 和 [内网地址] 和 [内网地址]')
  assert.deepEqual(result.hits, ['internal-ip', 'internal-ip', 'internal-ip'])
})

test('sanitizeReply：内网 URL 被抹成 [链接]，不含路径的外链原样保留', () => {
  const result = sanitizeReply('看 http://localhost:3000/api 和 https://wiki.internal.corp/x')
  assert.equal(result.text, '看 [链接] 和 [链接]')
  assert.deepEqual(result.hits, ['internal-url', 'internal-url'])

  const external = sanitizeReply('官网 https://example.com 可以打开')
  assert.equal(external.text, '官网 https://example.com 可以打开')
})

test('sanitizeReply：带路径的公网 URL 原样保留', () => {
  const result = sanitizeReply('文档在 https://alidocs.dingtalk.com/i/nodes/abc123 这里')
  assert.ok(
    result.text.includes('https://alidocs.dingtalk.com/i/nodes/abc123'),
    `公网 URL 应原样保留，实际 ${JSON.stringify(result.text)}`,
  )
  assert.ok(!result.hits.includes('path'), '保留公网 URL 不应记 path 命中')
})

test('sanitizeReply：内网 URL 仍被抹成 [链接]', () => {
  const result = sanitizeReply('接口 https://192.168.1.5/api/x 别外传')
  assert.ok(result.text.includes('[链接]'), `应包含 [链接]，实际 ${JSON.stringify(result.text)}`)
  assert.ok(!result.text.includes('192.168'), '内网地址不应残留')
})

test('sanitizeReply：内网 IP 仍被抹成 [内网地址]', () => {
  const result = sanitizeReply('服务器 10.0.0.8 上')
  assert.ok(result.text.includes('[内网地址]'), `应包含 [内网地址]，实际 ${JSON.stringify(result.text)}`)
})

test('sanitizeReply：无路径的公网 URL 仍原样保留', () => {
  const result = sanitizeReply('官网 https://example.com 可以打开')
  assert.equal(result.text, '官网 https://example.com 可以打开')
})

test('sanitizeReply：POSIX 绝对路径仍被抹成 [路径]', () => {
  const result = sanitizeReply('见 /Users/a/b/c.js 这个文件')
  assert.ok(result.text.includes('[路径]'), `应包含 [路径]，实际 ${JSON.stringify(result.text)}`)
  assert.ok(!result.text.includes('/Users'), '绝对路径不应残留')
})

test('sanitizeReply：blockedWords 命中被替换成 *** 并记入 hits', () => {
  const result = sanitizeReply('星海科技的项目下周上线', { blockedWords: ['星海科技', '   '] })
  assert.equal(result.text, '***的项目下周上线')
  assert.deepEqual(result.hits, ['blocked-word:星海科技'])
})

test('sanitizeReply：超过 maxChars 被截断并以省略号结尾', () => {
  const result = sanitizeReply('星光'.repeat(60), { maxChars: 20 })
  assert.equal(result.changed, true)
  assert.ok(result.text.endsWith('…'))
  assert.ok(result.text.length <= 21, `截断后长度应不超过 maxChars+1，实际 ${result.text.length}`)
  assert.deepEqual(result.hits, ['truncated'])
})

test('sanitizeReply：干净文本 changed=false 且 hits 为空', () => {
  const result = sanitizeReply('收到，我看下，下午回你。')
  assert.equal(result.changed, false)
  assert.deepEqual(result.hits, [])
  assert.equal(result.text, '收到，我看下，下午回你。')
})

test('sanitizeReply：空输入返回空文本且不算改动', () => {
  const result = sanitizeReply(undefined)
  assert.equal(result.text, '')
  assert.equal(result.changed, false)
  assert.deepEqual(result.hits, [])
})

test('normalizeMarkdown：标题统一成 ###、列表符号统一成 - 、有序列表统一成 1.', () => {
  const out = normalizeMarkdown('# 标题\n\n* 一条\n• 两条\n1) 第一条\n\n\n\n末尾  ')
  assert.equal(out, '### 标题\n\n- 一条\n- 两条\n1. 第一条\n\n末尾')
})
