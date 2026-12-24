/**
 * 模型输出解析层测试：classify.js 的 parseClassify、agent.js 的
 * extractJsonObject / cleanReply / parseJsonRun / buildPrompt / buildModelOverlay。
 * 全部为纯函数，不 spawn 子进程、不发网络请求。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseClassify } from '../src/host/classify.js'
import {
  buildModelOverlay,
  buildPrompt,
  cleanReply,
  extractJsonObject,
  parseJsonRun,
} from '../src/host/agent.js'

// ------------------------------------------------------------------ parseClassify

test('parseClassify：business / chat / off-topic 三种标准 JSON 都能解析', () => {
  assert.deepEqual(parseClassify('{"scope":"business","reason":"问接口"}'), { scope: 'business', reason: '问接口' })
  assert.deepEqual(parseClassify('{"scope":"chat","reason":"寒暄"}'), { scope: 'chat', reason: '寒暄' })
  assert.deepEqual(parseClassify('{"scope":"off-topic","reason":"私人"}'), { scope: 'off-topic', reason: '私人' })
})

test('parseClassify：被 ```json 围栏包裹的能解析', () => {
  const result = parseClassify('```json\n{"scope":"chat","reason":"寒暄"}\n```')
  assert.deepEqual(result, { scope: 'chat', reason: '寒暄' })
})

test('parseClassify：前后带解释文字的能解析', () => {
  const result = parseClassify('我认为这是 {"scope":"business","reason":"查代码"} 结果')
  assert.deepEqual(result, { scope: 'business', reason: '查代码' })
})

test('parseClassify：完全非法输入返回 null', () => {
  assert.equal(parseClassify('完全不是 JSON'), null)
  assert.equal(parseClassify(''), null)
  assert.equal(parseClassify('{"scope":"unknown","reason":"瞎猜"}'), null)
})

test('parseClassify：二次编码（外层 JSON 的 text 字段里再套 JSON）能解析', () => {
  const outer = JSON.stringify({ type: 'final', text: JSON.stringify({ scope: 'chat', reason: '寒暄' }) })
  assert.deepEqual(parseClassify(outer), { scope: 'chat', reason: '寒暄' })
})

test('parseClassify：scope 大小写不敏感、reason 截断到 40 字', () => {
  const result = parseClassify(JSON.stringify({ scope: ' BUSINESS ', reason: '字'.repeat(80) }))
  assert.equal(result.scope, 'business')
  assert.equal(result.reason.length, 40)
})

// ------------------------------------------------------------------ extractJsonObject

test('extractJsonObject：裸 JSON 对象能解析', () => {
  assert.deepEqual(extractJsonObject('{"reply":"收到"}'), { reply: '收到' })
})

test('extractJsonObject：带代码围栏能解析', () => {
  assert.deepEqual(extractJsonObject('```json\n{"reply":"收到"}\n```'), { reply: '收到' })
})

test('extractJsonObject：前后有文字能解析', () => {
  assert.deepEqual(extractJsonObject('好的，结果如下：{"reply":"收到"} 以上'), { reply: '收到' })
})

test('extractJsonObject：没有 JSON 时返回 null', () => {
  assert.equal(extractJsonObject('这里没有对象'), null)
  assert.equal(extractJsonObject(''), null)
  assert.equal(extractJsonObject('{ 坏掉的 json }'), null)
})

// ------------------------------------------------------------------ cleanReply

test('cleanReply：去掉「回复：」「答复:」等前缀', () => {
  assert.equal(cleanReply('回复：收到'), '收到')
  assert.equal(cleanReply('答复:好的'), '好的')
  assert.equal(cleanReply('Reply: ok'), 'ok')
})

test('cleanReply：去掉整体包裹的英文/中文引号', () => {
  assert.equal(cleanReply('"收到"'), '收到')
  assert.equal(cleanReply('“收到”'), '收到')
})

test('cleanReply：去掉围栏', () => {
  assert.equal(cleanReply('```markdown\n收到\n```'), '收到')
})

test('cleanReply：多行内容不会被引号规则误伤', () => {
  const raw = '"第一行\n第二行"'
  assert.equal(cleanReply(raw), raw)
})

// ------------------------------------------------------------------ parseJsonRun

test('parseJsonRun：session 事件取到 sessionId', () => {
  const result = parseJsonRun('{"type":"session","sessionId":"s1"}')
  assert.equal(result.sessionId, 's1')
  assert.equal(result.text, '')
  assert.equal(result.failure, '')
})

test('parseJsonRun：final 事件取到 text', () => {
  const result = parseJsonRun('{"type":"final","text":"你好"}')
  assert.equal(result.text, '你好')
})

test('parseJsonRun：error 事件取到 failure', () => {
  const result = parseJsonRun('{"type":"error","message":"NO_ADAPTER"}')
  assert.equal(result.failure, 'NO_ADAPTER')
})

test('parseJsonRun：status/turn_end 且 reason.kind=error 时取到 failure', () => {
  const line = '{"type":"status","phase":"turn_end","reason":{"kind":"error","error":{"message":"boom"}}}'
  assert.equal(parseJsonRun(line).failure, 'boom')
})

test('parseJsonRun：空输入与非 JSON 行不抛异常', () => {
  assert.deepEqual(parseJsonRun(''), { sessionId: '', text: '', failure: '' })
  assert.deepEqual(parseJsonRun('\n\n噪声行\n{"type":"final","text":"ok"}\n'), {
    sessionId: '',
    text: 'ok',
    failure: '',
  })
})

// ------------------------------------------------------------------ buildPrompt

const PROMPT_INPUT = {
  selfName: '张三',
  contact: '李四',
  messages: [{ text: '订单接口的鉴权怎么配？' }],
  history: [],
  persona: '语气自然',
  replyMarker: '（本条由助手代答）',
  maxReplyChars: 800,
  scope: '只回答合同系统相关问题',
  previous: null,
  note: '',
}

test('buildPrompt：输出包含传入的回答范围', () => {
  const prompt = buildPrompt(PROMPT_INPUT)
  assert.ok(prompt.includes('回答范围：只回答合同系统相关问题'))
})

test('buildPrompt：输出包含带 confidence 与 needsHuman 的 JSON 输出格式要求', () => {
  const prompt = buildPrompt(PROMPT_INPUT)
  assert.ok(prompt.includes('"confidence"'))
  assert.ok(prompt.includes('"needsHuman"'))
  assert.ok(prompt.includes('只输出一个 JSON 对象'))
})

test('buildPrompt：输出包含消息正文与对方名字', () => {
  const prompt = buildPrompt(PROMPT_INPUT)
  assert.ok(prompt.includes('订单接口的鉴权怎么配？'))
  assert.ok(prompt.includes('【钉钉·李四】'))
})

test('buildPrompt：history 非空时包含上下文段落，为空时不出现该段落', () => {
  const withHistory = buildPrompt({
    ...PROMPT_INPUT,
    history: [
      { direction: 'in', sender: '李四', text: '在吗' },
      { direction: 'out', sender: '', text: '在的' },
    ],
  })
  assert.ok(withHistory.includes('【同一来源的近期上下文（从旧到新）】'))
  assert.ok(withHistory.includes('- 李四：在吗'))
  assert.ok(withHistory.includes('- 张三：在的'))

  const withoutHistory = buildPrompt(PROMPT_INPUT)
  assert.equal(withoutHistory.includes('【同一来源的近期上下文（从旧到新）】'), false)
})

test('buildPrompt：包含「不要编造」等硬约束与字数上限', () => {
  const prompt = buildPrompt(PROMPT_INPUT)
  assert.ok(prompt.includes('不要编造事实、时间、金额、承诺或上下文里不存在的信息'))
  assert.ok(prompt.includes('回复正文不超过 800 字'))
  assert.ok(prompt.includes('不要写表格'))
})

test('buildPrompt：previous 与 note 非空时追加对应段落', () => {
  const prompt = buildPrompt({
    ...PROMPT_INPUT,
    previous: { text: '上一版正文', reason: '信息不足' },
    note: '语气再正式一点',
  })
  assert.ok(prompt.includes('【上一版建议（本人觉得不够好，要求重新生成）】'))
  assert.ok(prompt.includes('上一版正文'))
  assert.ok(prompt.includes('【本人对这次的补充要求（必须遵守）】'))
  assert.ok(prompt.includes('语气再正式一点'))
})

// ------------------------------------------------------------------ buildModelOverlay

test('buildModelOverlay：provider 或 model 缺失时返回空串', () => {
  assert.equal(buildModelOverlay({}), '')
  assert.equal(buildModelOverlay({ provider: 'p' }), '')
  assert.equal(buildModelOverlay({ model: 'm' }), '')
})

test('buildModelOverlay：都有时返回含 agent-default-model 与 provider/model 的 YAML', () => {
  const yaml = buildModelOverlay({ provider: 'acme', model: 'demo-model' })
  assert.ok(yaml.includes('- id: agent-default-model'))
  assert.ok(yaml.includes('provider: "acme"'))
  assert.ok(yaml.includes('model: "demo-model"'))
  assert.equal(yaml.includes('reasoningEffort'), false)
})

test('buildModelOverlay：reasoningEffort 与 providerRow 一并写入', () => {
  const yaml = buildModelOverlay({
    provider: 'acme',
    model: 'demo-model',
    reasoningEffort: 'high',
    providerRow: '- id: acme-adapter\n  config:\n    key: x',
  })
  assert.ok(yaml.includes('reasoningEffort: "high"'))
  assert.ok(yaml.includes('- id: acme-adapter'))
})
