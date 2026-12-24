/**
 * 宿主侧纯函数测试：名单归一化/匹配、拆条、正文组装、发送参数、事件解析、常量。
 * 不启动 DingtalkAgentService，不 spawn 进程，不读写 state.json。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  CONFIG_KEYS,
  DEFAULT_MUTED_SENDERS,
  HOST_BUILD,
  ROUTE_PREFIX,
  buildSendArgs,
  composeReplyBody,
  detectMessageKind,
  extractImageRefs,
  normalizeSenderList,
  normalizeWorkspaceRules,
  pickWorkspaceRule,
  planReplyParts,
  resolveWorkspaceIdFor,
  senderListHas,
  stripImageMarkers,
} from '../src/host/service.js'
import { detectBot, isMutedSender, readMsgType, readSenderType, shouldSkip } from '../src/host/events.js'

// ------------------------------------------------------------------ 名单

test('normalizeSenderList：字符串转成 {id,name}', () => {
  assert.deepEqual(normalizeSenderList(['张三', '李四']), [
    { id: '张三', name: '张三' },
    { id: '李四', name: '李四' },
  ])
})

test('normalizeSenderList：{id,name} 对象保留，name 缺失时回落到 id', () => {
  assert.deepEqual(normalizeSenderList([{ id: 'u1', name: '张三' }, { id: 'u2' }]), [
    { id: 'u1', name: '张三' },
    { id: 'u2', name: 'u2' },
  ])
})

test('normalizeSenderList：空白项与空 id 被丢弃', () => {
  assert.deepEqual(normalizeSenderList(['  ', '', null, { id: '  ' }, '王五']), [{ id: '王五', name: '王五' }])
})

test('normalizeSenderList：重复项不会被去重（按当前实现）', () => {
  assert.deepEqual(normalizeSenderList(['张三', '张三']), [
    { id: '张三', name: '张三' },
    { id: '张三', name: '张三' },
  ])
})

test('normalizeSenderList：非数组输入返回空数组', () => {
  assert.deepEqual(normalizeSenderList(undefined), [])
  assert.deepEqual(normalizeSenderList('张三'), [])
})

test('senderListHas：senderId 精确命中 id（忽略大小写与空格）', () => {
  const list = normalizeSenderList([{ id: 'u1', name: '张三' }])
  const result = senderListHas(list, '李四', ' U1 ')
  assert.equal(result.hit, true)
  assert.equal(result.item.id, 'u1')
})

test('senderListHas：手输名单项按名字命中', () => {
  const list = normalizeSenderList(['张三'])
  assert.equal(senderListHas(list, ' 张三 ', '').hit, true)
})

test('senderListHas：搜索选中的人（id≠name）不会按名字误伤', () => {
  const list = normalizeSenderList([{ id: 'u1', name: '张三' }])
  const result = senderListHas(list, '张三', 'u9')
  assert.equal(result.hit, false)
  assert.equal(result.item, null)
})

test('senderListHas：都不命中返回 hit=false', () => {
  const list = normalizeSenderList([{ id: 'u1', name: '张三' }])
  assert.deepEqual(senderListHas(list, '王五', 'u999'), { hit: false, item: null })
  assert.deepEqual(senderListHas([], '张三', 'u1'), { hit: false, item: null })
})

// ------------------------------------------------------------------ 拆条

// 回归：Markdown 正文的换行是排版（标题/列表/段落），不是消息分隔符。
// 早先按换行拆条，曾把一条完整回复碎成「### 本地跑」这种独立消息发出去。
test('planReplyParts：多行 Markdown 文本保持为一条，不按换行拆', () => {
  assert.deepEqual(planReplyParts({ text: '第一行\n第二行\n第三行', multiSend: true, max: 5 }), [
    '第一行\n第二行\n第三行',
  ])
})

test('planReplyParts：模型给的多条不超过 max；纯文本不受 max 影响', () => {
  assert.deepEqual(planReplyParts({ text: '正文', replies: ['一', '二', '三', '四'], multiSend: true, max: 2 }), ['一', '二'])
  assert.deepEqual(planReplyParts({ text: '一\n二\n三\n四', multiSend: true, max: 2 }), ['一\n二\n三\n四'])
})

test('planReplyParts：模型给的 replies 多于一条时优先使用', () => {
  assert.deepEqual(
    planReplyParts({ text: '整段正文', replies: ['甲', '乙'], multiSend: true, max: 5 }),
    ['甲', '乙'],
  )
})

test('planReplyParts：multiSend=false 时只返回一条', () => {
  assert.deepEqual(planReplyParts({ text: '甲\n乙', multiSend: false }), ['甲\n乙'])
})

test('planReplyParts：空输入返回空数组', () => {
  assert.deepEqual(planReplyParts({ text: '', multiSend: true }), [])
  assert.deepEqual(planReplyParts({ text: '   ', multiSend: false }), [])
})

test('planReplyParts：模型给的重复条目被去掉', () => {
  assert.deepEqual(planReplyParts({ text: '正文', replies: ['同一句', '同一句', '换一句'], multiSend: true, max: 5 }), [
    '同一句',
    '换一句',
  ])
})

// ------------------------------------------------------------------ 正文组装

test('composeReplyBody：replyPrefix 直接拼在正文前面（中间不加空格）', () => {
  const body = composeReplyBody({ record: { kind: 'dm' }, text: '收到', replyPrefix: '【自动回复】' })
  assert.equal(body, '【自动回复】收到')
})

test('composeReplyBody：群消息 atSender=true 时加 `<@senderId> ` 前缀', () => {
  const body = composeReplyBody({
    record: { kind: 'group', senderId: 'u1' },
    text: '收到',
    replyPrefix: '【自动回复】',
    atSender: true,
  })
  assert.equal(body, '<@u1> 【自动回复】收到')
})

test('composeReplyBody：私信不加 @ 前缀，空正文的处理按实现', () => {
  assert.equal(composeReplyBody({ record: { kind: 'dm', senderId: 'u1' }, text: '收到', atSender: true }), '收到')
  assert.equal(composeReplyBody({ record: { kind: 'dm' }, text: '', atSender: true }), '')
  // 群 + atSender 且正文为空时只剩 @ 前缀（调用方会先过滤空正文，这里记录实现行为）。
  assert.equal(composeReplyBody({ record: { kind: 'group', senderId: 'u1' }, text: '', atSender: true }), '<@u1>')
})

// ------------------------------------------------------------------ 发送参数

test('buildSendArgs：dryRun=true 时带 --dry-run 而不是 --yes', () => {
  const args = buildSendArgs({ record: { kind: 'dm', senderId: 'u1', id: 'm1' }, body: 'hi', dryRun: true })
  assert.ok(args.includes('--dry-run'))
  assert.equal(args.includes('--yes'), false)
  assert.deepEqual(args.slice(0, 3), ['chat', 'message', 'send'])
})

test('buildSendArgs：群消息带 --group，私信带 --open-dingtalk-id', () => {
  const group = buildSendArgs({ record: { kind: 'group', conversationId: 'c1', senderId: 'u1', id: 'm1' }, body: 'hi' })
  assert.deepEqual(group, [
    'chat',
    'message',
    'send',
    '-f',
    'json',
    '--conversation-id',
    'c1',
    '--content',
    'hi',
    '--idempotency-key',
    'dsh-dingtalk-m1',
    '--ai-tag=true',
    '--yes',
  ])

  const dm = buildSendArgs({ record: { kind: 'dm', senderId: 'u1', id: 'm1' }, body: 'hi' })
  assert.deepEqual(dm, [
    'chat',
    'message',
    'send',
    '-f',
    'json',
    '--open-dingtalk-id',
    'u1',
    '--content',
    'hi',
    '--idempotency-key',
    'dsh-dingtalk-m1',
    '--ai-tag=true',
    '--yes',
  ])
})

test('buildSendArgs：atSender 影响 --at-open-dingtalk-ids', () => {
  const withAt = buildSendArgs({ record: { kind: 'group', conversationId: 'c1', senderId: 'u1', id: 'm1' }, body: 'hi', atSender: true })
  assert.deepEqual(withAt.slice(withAt.indexOf('--at-open-dingtalk-ids'), withAt.indexOf('--at-open-dingtalk-ids') + 2), ['--at-open-dingtalk-ids', 'u1'])

  const withoutAt = buildSendArgs({ record: { kind: 'group', conversationId: 'c1', senderId: 'u1', id: 'm1' }, body: 'hi' })
  assert.equal(withoutAt.includes('--at-open-dingtalk-ids'), false)
})

test('buildSendArgs：partIndex 与 attempt 影响幂等键', () => {
  const key = (options) => {
    const args = buildSendArgs({ record: { kind: 'dm', senderId: 'u1', id: 'm1' }, body: 'hi', ...options })
    return args[args.indexOf('--idempotency-key') + 1]
  }
  assert.equal(key({}), 'dsh-dingtalk-m1')
  assert.equal(key({ partIndex: 2 }), 'dsh-dingtalk-m1-p2')
  assert.equal(key({ attempt: 1 }), 'dsh-dingtalk-m1-r2')
  assert.equal(key({ partIndex: 3, attempt: 2 }), 'dsh-dingtalk-m1-p3-r3')
})

test('buildSendArgs：一律不带 --ai-tag=false（保留钉钉原生 AI 角标）并追加 --profile', () => {
  const manual = buildSendArgs({ record: { kind: 'dm', senderId: 'u1', id: 'm1', profile: 'corp:user' }, body: 'hi' })
  assert.equal(manual.includes('--ai-tag=false'), false)
  assert.deepEqual(manual.slice(manual.indexOf('--profile'), manual.indexOf('--profile') + 2), ['--profile', 'corp:user'])

  const auto = buildSendArgs({ record: { kind: 'dm', senderId: 'u1', id: 'm1' }, body: 'hi', auto: true })
  assert.equal(auto.includes('--ai-tag=false'), false)

  // auto 开关只影响幂等键之外无差异：两种情况的参数应完全一致。
  const noProfile = buildSendArgs({ record: { kind: 'dm', senderId: 'u1', id: 'm1' }, body: 'hi' })
  assert.deepEqual(auto, noProfile)
})

// ------------------------------------------------------------------ 事件解析

test('detectMessageKind：私信事件返回 dm，群 @ 事件返回 group', () => {
  assert.equal(detectMessageKind({ event_type: 'user_im_message_receive_o2o_all' }), 'dm')
  assert.equal(detectMessageKind({ type: 'user_im_message_receive_at' }), 'group')
})

test('detectMessageKind：conversation_type=2 或带会话标题时按群处理，其余默认 dm', () => {
  assert.equal(detectMessageKind({ conversation_type: '2' }), 'group')
  assert.equal(detectMessageKind({ conversation_title: '合同系统讨论组' }), 'group')
  assert.equal(detectMessageKind({}), 'dm')
})

test('stripImageMarkers：图片占位标记被换成 [图片]', () => {
  assert.equal(stripImageMarkers('[图片消息](mediaId=@abc) 请看看'), '[图片] 请看看')
  assert.equal(stripImageMarkers('没有图片'), '没有图片')
})

test('extractImageRefs：从事件正文抽出图片 mediaId 并去重', () => {
  const refs = extractImageRefs({
    content: '[图片消息](mediaId=@abc) 和 [图片消息](mediaId=@abc) 还有 [图片消息](mediaId=@def)',
  })
  assert.deepEqual(refs, [{ mediaId: '@abc' }, { mediaId: '@def' }])
  assert.deepEqual(extractImageRefs({ content: '纯文字' }), [])
  assert.deepEqual(extractImageRefs({}), [])
})

// ------------------------------------------------------------------ 常量

test('CONFIG_KEYS：恰好 49 个且无重复', () => {
  assert.equal(CONFIG_KEYS.length, 49)
  assert.equal(new Set(CONFIG_KEYS).size, 49)
  assert.ok(CONFIG_KEYS.includes('workspaceRules'), 'CONFIG_KEYS 缺 workspaceRules')
})

test('ROUTE_PREFIX：严格等于 /api/dingtalk-zhida2', () => {
  assert.equal(ROUTE_PREFIX, '/api/dingtalk-zhida2')
})

test('HOST_BUILD：以 2.0.0 开头', () => {
  assert.equal(typeof HOST_BUILD, 'string')
  assert.equal(HOST_BUILD.indexOf('2.0.0'), 0)
})

test('DEFAULT_MUTED_SENDERS：非空数组且元素都是非空字符串', () => {
  assert.ok(Array.isArray(DEFAULT_MUTED_SENDERS))
  assert.ok(DEFAULT_MUTED_SENDERS.length > 0)
  for (const item of DEFAULT_MUTED_SENDERS) {
    assert.equal(typeof item, 'string')
    assert.ok(item.trim() !== '')
  }
})

// -------------------------------------- 机器人 / 应用号判定（智答 1.0 移植，三条规则）

test('detectBot：senderType=robot / bot / app 命中', () => {
  assert.deepEqual(detectBot({ senderType: 'robot' }), { hit: true, reason: 'senderType=robot' })
  assert.equal(detectBot({ sender_type: 'BOT' }).hit, true)
  assert.equal(detectBot({ data: JSON.stringify({ senderType: 'app' }) }).hit, true)
})

test('detectBot：带 robotCode 命中（顶层与 data 内）', () => {
  assert.deepEqual(detectBot({ robotCode: 'x' }), { hit: true, reason: 'robotCode' })
  assert.equal(detectBot({ data: JSON.stringify({ robot_code: 'y' }) }).hit, true)
})

test('detectBot：服务号卡片命中，真人文本不命中', () => {
  assert.deepEqual(detectBot({ msgType: 'interactivecard', senderType: 'user' }), { hit: true, reason: '服务号卡片' })
  assert.equal(detectBot({ msgType: 'interactiveCard', senderType: '' }).hit, true)
  assert.deepEqual(detectBot({ senderType: 'user', msgType: 'text' }), { hit: false, reason: '' })
  assert.deepEqual(detectBot({}), { hit: false, reason: '' })
})

test('readSenderType / readMsgType：顶层、data、data 字符串都能读，值统一小写', () => {
  assert.equal(readSenderType({ senderType: 'Robot' }), 'robot')
  assert.equal(readSenderType({ data: { sender_type: 'USER' } }), 'user')
  assert.equal(readMsgType({ data: '{"msgType":"interactiveCard"}' }), 'interactivecard')
  assert.equal(readMsgType({}), '')
})

test('isMutedSender：名单项字符串与对象两种形态都能命中，空名单不过滤', () => {
  assert.deepEqual(isMutedSender('资讯', '', ['资讯']), { hit: true, reason: '资讯' })
  assert.equal(isMutedSender('张三', 'u1', [{ id: 'u1', name: '张三' }]).hit, true)
  assert.equal(isMutedSender('李四', 'u9', ['资讯']).hit, false)
  assert.equal(isMutedSender('资讯', '', []).hit, false)
})

test('shouldSkip：机器人优先于不回复名单，两种原因分开记录', () => {
  assert.deepEqual(shouldSkip({ senderType: 'robot' }, '资讯', '', ['资讯']), { hit: true, reason: 'senderType=robot' })
  assert.deepEqual(shouldSkip({ senderType: 'user', msgType: 'text' }, '资讯', '', ['资讯']), { hit: true, reason: '名单：资讯' })
  assert.equal(shouldSkip({ senderType: 'user', msgType: 'text' }, '张三', 'u1', ['资讯']).hit, false)
})

// ------------------------------------------------- 关键词 → 工作区（workspaceRules）

const RULES = [
  { keywords: ['合同'], workspaceId: 'ws-contract', note: '' },
  { keywords: ['合同模板'], workspaceId: 'ws-template', note: '' },
  { keywords: ['报表'], workspaceId: 'ws-report', note: '' },
  { keywords: ['CTB'], workspaceId: 'ws-ctb', note: '' },
]

// 回归：英文关键词必须整词匹配。`os` 按子串匹配会被 localhost / macOS / POS 误伤——
// 曾导致「贴了 localhost 链接的国内问题」被路由到海外仓，回答里全是 contract-pro。
test('pickWorkspaceRule：英文关键词整词匹配，不被 localhost / macOS / POS 误伤', () => {
  const rules = [
    { keywords: ['海外', 'os'], workspaceId: 'ws-overseas' },
    { keywords: ['合同'], workspaceId: 'ws-domestic' },
  ]
  // 钉钉里最常见的形态：Markdown 链接里带 localhost
  assert.equal(
    pickWorkspaceRule(rules, '[链接](http://localhost:8001/contract/template/import) 这个服务日志在哪'),
    null,
  )
  assert.equal(pickWorkspaceRule(rules, '帮我看下 macOS 上的构建'), null)
  assert.equal(pickWorkspaceRule(rules, 'POS机相关配置'), null)
  // 真正的海外标识照常命中（含纯 os 一词）
  assert.equal(pickWorkspaceRule(rules, 'os-contract 这个接口怎么调')?.workspaceId, 'ws-overseas')
  assert.equal(pickWorkspaceRule(rules, 'OS系统日志在哪')?.workspaceId, 'ws-overseas')
  assert.equal(pickWorkspaceRule(rules, 'CTC OS 那边怎么部署')?.workspaceId, 'ws-overseas')
  assert.equal(pickWorkspaceRule(rules, 'os 那边怎么部署')?.workspaceId, 'ws-overseas')
})

test('pickWorkspaceRule：中文关键词仍是子串匹配', () => {
  const rules = [{ keywords: ['海外'], workspaceId: 'ws-overseas' }]
  assert.equal(pickWorkspaceRule(rules, '帮我查一下海外合同')?.workspaceId, 'ws-overseas')
  assert.equal(pickWorkspaceRule(rules, '海外')?.workspaceId, 'ws-overseas')
})

test('pickWorkspaceRule：命中单个关键词返回对应规则', () => {
  const rule = pickWorkspaceRule(RULES, '帮我看下报表的口径')
  assert.equal(rule.workspaceId, 'ws-report')
})

test('pickWorkspaceRule：多条命中时按配置顺序取第一条（不再看关键词长度）', () => {
  // RULES 里「合同」排在「合同模板」前面：正文同时命中两者，取靠前的「合同」规则
  assert.equal(pickWorkspaceRule(RULES, '合同模板里那一栏怎么填').workspaceId, 'ws-contract')
  // 把长关键词那条挪到前面，同一句正文才轮到它——顺序即优先级
  const specificFirst = [
    { keywords: ['合同模板'], workspaceId: 'ws-template', note: '' },
    { keywords: ['合同'], workspaceId: 'ws-contract', note: '' },
  ]
  assert.equal(pickWorkspaceRule(specificFirst, '合同模板里那一栏怎么填').workspaceId, 'ws-template')
})

test('pickWorkspaceRule：命中关键词等长时同样取配置数组里靠前的那条', () => {
  const rules = [
    { keywords: ['报表'], workspaceId: 'ws-first', note: '' },
    { keywords: ['合同'], workspaceId: 'ws-second', note: '' },
  ]
  assert.equal(pickWorkspaceRule(rules, '报表和合同都要').workspaceId, 'ws-first')
  // 反过来把顺序倒一下，同一句正文应该改命中后出现的那条
  assert.equal(pickWorkspaceRule([...rules].reverse(), '报表和合同都要').workspaceId, 'ws-second')
})

test('pickWorkspaceRule：真实冲突场景——短标识 os 靠前时，「os-contract」走海外而不是国内', () => {
  const rules = [
    { keywords: ['os', '海外'], workspaceId: 'WS-OVERSEAS', note: '' },
    { keywords: ['合同', 'contract'], workspaceId: 'WS-DOMESTIC', note: '' },
  ]
  assert.equal(pickWorkspaceRule(rules, 'os-contract 这个接口怎么调').workspaceId, 'WS-OVERSEAS')
  // 纯国内消息没有 os/海外 关键词，仍落到国内规则
  assert.equal(pickWorkspaceRule(rules, '帮我查合同 44202312170005').workspaceId, 'WS-DOMESTIC')
  assert.equal(pickWorkspaceRule(rules, '帮我查一下海外合同 44202312170005').workspaceId, 'WS-OVERSEAS')
  assert.equal(pickWorkspaceRule(rules, '这个接口怎么调'), null)
})

test('pickWorkspaceRule：匹配不区分大小写（关键词与正文各自大小写都能中）', () => {
  assert.equal(pickWorkspaceRule(RULES, 'ctb 这个模块在哪').workspaceId, 'ws-ctb')
  assert.equal(pickWorkspaceRule([{ keywords: ['Contract'], workspaceId: 'ws-c', note: '' }], 'CONTRACT 表').workspaceId, 'ws-c')
  // CTB 写成小写、正文里是中文时也照样命中（用单条规则避免顺序干扰）
  assert.equal(pickWorkspaceRule([{ keywords: ['CTB'], workspaceId: 'ws-ctb', note: '' }], '合同模板里的 ctb 字段').workspaceId, 'ws-ctb')
})

test('pickWorkspaceRule：空关键词/空白关键词被跳过，不会让规则「全命中」', () => {
  const rules = [{ keywords: ['', '   '], workspaceId: 'ws-empty', note: '' }]
  assert.equal(pickWorkspaceRule(rules, '随便一句话'), null)
  // 空关键词排在长关键词前面也不影响命中结果
  const mixed = [{ keywords: ['', '合同模板'], workspaceId: 'ws-mixed', note: '' }]
  assert.equal(pickWorkspaceRule(mixed, '合同模板怎么用').workspaceId, 'ws-mixed')
})

test('pickWorkspaceRule：都不命中返回 null（调用方据此回退默认工作区）', () => {
  assert.equal(pickWorkspaceRule(RULES, '今天天气不错'), null)
  assert.equal(pickWorkspaceRule([], '合同模板'), null)
  assert.equal(pickWorkspaceRule(null, '合同模板'), null)
  assert.equal(pickWorkspaceRule(RULES, ''), null)
  assert.equal(pickWorkspaceRule(RULES, undefined), null)
})

test('resolveWorkspaceIdFor：未命中回退默认工作区，命中用规则里的，都为空时返回空串', () => {
  assert.equal(resolveWorkspaceIdFor(RULES, '今天天气不错', 'ws-default'), 'ws-default')
  assert.equal(resolveWorkspaceIdFor(RULES, '报表口径', 'ws-default'), 'ws-report')
  assert.equal(resolveWorkspaceIdFor(RULES, '今天天气不错', ''), '')
  assert.equal(resolveWorkspaceIdFor([], '报表口径', undefined), '')
})

test('normalizeWorkspaceRules：脏结构容错成空数组，空 workspaceId 的规则被丢弃', () => {
  assert.deepEqual(normalizeWorkspaceRules(undefined), [])
  assert.deepEqual(normalizeWorkspaceRules('not-an-array'), [])
  assert.deepEqual(normalizeWorkspaceRules([null, 'x', 42, [], {}]), [])
  assert.deepEqual(normalizeWorkspaceRules([{ keywords: ['合同'], workspaceId: '  ' }]), [])
})

test('normalizeWorkspaceRules：keywords 去空白去重、note 兜成字符串', () => {
  assert.deepEqual(
    normalizeWorkspaceRules([
      { keywords: [' 合同 ', '合同', '', '  ', '模板'], workspaceId: ' ws-a ', note: undefined },
      { keywords: null, workspaceId: 'ws-b', note: '报表用' },
    ]),
    [
      { keywords: ['合同', '模板'], workspaceId: 'ws-a', note: '' },
      { keywords: [], workspaceId: 'ws-b', note: '报表用' },
    ],
  )
})
