/**
 * 跨文件契约测试：前端 client.js / 宿主 service.js / config.js / index.js / cordis.patch.yml
 * 之间「同一件事必须是同一个字面量」的活文档。
 *
 * 只读源码文本做正则比对，不动态 import config.js（插件目录没有 node_modules）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { CONFIG_KEYS, HOST_BUILD, ROUTE_PREFIX } from '../src/host/service.js'

const read = (relative) => fs.readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')
const CLIENT = read('client.js')
const SERVICE = read('src/host/service.js')
const CONFIG = read('src/host/config.js')
const PATCH = read('cordis.patch.yml')
const INDEX = read('index.js')

/** 取 client.js 里某个顶层常量的字符串字面量。 */
function clientConst(name) {
  const match = CLIENT.match(new RegExp(`const ${name}\\s*=\\s*'([^']*)'`))
  assert.ok(match, `client.js 里找不到 const ${name} = '...'`)
  return match[1]
}

/** client.js 的 STATUS 表 key 集合。 */
function clientStatusKeys() {
  const start = CLIENT.indexOf('const STATUS = {')
  assert.ok(start >= 0, 'client.js 里找不到 const STATUS = {')
  const block = CLIENT.slice(start, CLIENT.indexOf('\n    }\n', start) + 6)
  const keys = new Set()
  for (const line of block.split('\n')) {
    const match = line.match(/^\s+'?([\w-]+)'?:\s*\{\s*label:/)
    if (match) keys.add(match[1])
  }
  return keys
}

/**
 * 宿主侧消息记录真正会写进去的 status 字面量。
 * 排除 entry.status / step.status / this.login.status（那些是 listener/profile 的状态）。
 * 三元表达式里 `result.format === 'json-empty'` 这类比较操作数不是状态值，先剔掉。
 */
function serviceRecordStatuses() {
  const statuses = new Set()
  const assignment = /\b(?:record|current|item|message)\.status\s*=(?!=)\s*([^\n;]+)/g
  for (const match of SERVICE.matchAll(assignment)) {
    const rhs = match[1].replace(/[!=]==?\s*'[^']*'/g, ' ')
    for (const quoted of rhs.matchAll(/'([^']*)'/g)) {
      const value = quoted[1].trim()
      if (value !== '') statuses.add(value)
    }
  }
  return statuses
}

/** client.js 发出去的 action 类型（排除 HTML 的 input type）。 */
function clientActionTypes() {
  const htmlTypes = new Set(['button', 'range', 'number', 'checkbox', 'text', 'radio', 'submit'])
  const types = new Set()
  for (const match of CLIENT.matchAll(/type:\s*'([^']+)'/g)) {
    if (!htmlTypes.has(match[1])) types.add(match[1])
  }
  return types
}

/** service.js 的 switch 分支。 */
function serviceCaseActions() {
  const actions = new Set()
  for (const match of SERVICE.matchAll(/^\s+case\s+'([^']+)':/gm)) actions.add(match[1])
  return actions
}

/** config.js 的字段名（保持源码顺序）。 */
function configFieldNames() {
  const names = []
  for (const match of CONFIG.matchAll(/^ {2}([A-Za-z][A-Za-z0-9]*):\s*Schema\./gm)) names.push(match[1])
  return names
}

test('契约 1：client.js 的 API 等于 service.js 的 ROUTE_PREFIX', () => {
  assert.equal(clientConst('API'), ROUTE_PREFIX)
  assert.equal(ROUTE_PREFIX, '/api/dingtalk-zhida2')
})

test('契约 2：client.js 的 CLIENT_BUILD 是 service.js 的 HOST_BUILD 的前缀', () => {
  const clientBuild = clientConst('CLIENT_BUILD')
  assert.equal(HOST_BUILD.indexOf(clientBuild), 0, `CLIENT_BUILD=${clientBuild} 不是 HOST_BUILD=${HOST_BUILD} 的前缀`)
})

test('契约 3：前端 STATUS 表覆盖后端会写入的全部 record.status 字面量', () => {
  const keys = clientStatusKeys()
  const statuses = serviceRecordStatuses()
  // 防空转：正则抓不到东西时这条契约必须失败，而不是悄悄通过。
  assert.ok(keys.size >= 10, `STATUS 表只解析出 ${keys.size} 个 key`)
  assert.ok(statuses.size >= 5, `service.js 只解析出 ${statuses.size} 个 record.status 字面量`)
  const missing = [...statuses].filter((value) => !keys.has(value)).sort()
  assert.deepEqual(missing, [], `前端 STATUS 缺这些状态：${missing.join('、')}`)
})

test('契约 4：config.js 的 49 个字段与 CONFIG_KEYS 完全一致', () => {
  const fields = configFieldNames()
  assert.equal(fields.length, 49, `config.js 解析出 ${fields.length} 个字段`)
  assert.deepEqual([...fields].sort(), [...CONFIG_KEYS].sort())
  assert.equal(fields.length, new Set(fields).size, 'config.js 有重复字段')
})

test('契约 5：client.js 发出的每个 action 都能在 service.js 的 switch 里找到分支', () => {
  const types = clientActionTypes()
  const cases = serviceCaseActions()
  assert.ok(types.size >= 10, `client.js 只解析出 ${types.size} 个 action 类型`)
  assert.ok(cases.size >= 10, `service.js 只解析出 ${cases.size} 个 case 分支`)
  const missing = [...types].filter((type) => !cases.has(type)).sort()
  assert.deepEqual(missing, [], `service.js 缺这些 action 分支：${missing.join('、')}`)
})

test('契约 6：cordis.patch.yml 的 id 与 name 正确', () => {
  assert.match(PATCH, /-\s*id:\s*dingtalk-zhida2\s*\n/)
  assert.match(PATCH, /\n\s*name:\s*dsh-plugin-dingtalk-zhida\s*\n/)
})

test('契约 7：index.js 导出的 name 是 dingtalk-zhida2', () => {
  const match = INDEX.match(/export const name\s*=\s*'([^']+)'/)
  assert.ok(match, 'index.js 里找不到 export const name')
  assert.equal(match[1], 'dingtalk-zhida2')
})
