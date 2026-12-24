import Schema from '@deepseek-ai/schemastery'

/**
 * 钉钉智答 2.0 —— 插件配置（在 DSH 设置面板 → 插件 中可视化编辑）。
 * 前 29 个字段与旧版「钉钉消息自动化」完全一致，便于对照迁移；
 * 2.0 新增字段统一追加在末尾，不改变既有字段名、类型与默认值。
 */
export const Config = Schema.object({
  enabled: Schema.boolean()
    .default(true)
    .description('启用钉钉消息自动化：开启后会挂载 dws 事件监听并实时接收消息。'),

  dwsPath: Schema.string()
    .default('dws')
    .description('dws CLI 路径。默认使用 PATH 中的 dws，也可填绝对路径（如 E:\\app\\node\\dws.cmd）。'),

  dwsRegistry: Schema.string()
    .default('https://registry.npmjs.org/')
    .description('自动安装 / 更新 dws 时使用的 npm 源（只在点击「安装 dws」「更新 dws」时生效，可用国内镜像加速）。'),

  profiles: Schema.array(Schema.string())
    .default([])
    .description('要监听的组织 profile（形如 corpId:userId）。留空表示自动监听当前登录的组织。'),

  listenDirect: Schema.boolean()
    .default(true)
    .description('接收私信（单聊）消息。'),

  listenGroupAt: Schema.boolean()
    .default(true)
    .description('接收群聊中 @ 我的消息。'),

  autoReply: Schema.boolean()
    .default(false)
    .description('「自动回复」开关的初始状态。页面顶部开关可实时切换，切换后立即持久化。'),

  autoSuggest: Schema.boolean()
    .default(true)
    .description('收到消息后自动调用模型生成建议回复（关闭后需手动点「生成建议」）。'),

  minConfidence: Schema.number()
    .min(0)
    .max(1)
    .default(0.72)
    .description('自动回复的置信度阈值。模型自评低于该值、或认为需要人工判断时，改为弹框等待确认。'),

  contextMessages: Schema.number()
    .min(1)
    .max(20)
    .default(5)
    .description(
      '【已合并到 windowMessages】喂给模型的同来源历史条数。现在始终等于滑动窗口大小（窗口多大就喂多少条），填这个值不会生效，保留仅为兼容旧配置。要调上下文长度请改 windowMessages 或用收件箱顶部的「上下文窗口」下拉框。',
    ),

  windowMessages: Schema.number()
    .min(2)
    .max(20)
    .default(5)
    .description(
      '每个消息来源（私信按发送人、群 @ 按群）各自维护的滑动窗口长度，同时也是喂给模型的上下文条数。窗口只保留最近 N 条消息（含我的回复），新消息进来自动挤掉最早一条；AI 生成建议时只看本来源窗口里的内容，避免不同来源串味、也避免上下文过长。默认 5 条，范围 2–20。',
    ),

  remoteContext: Schema.boolean()
    .default(true)
    .description('生成建议回复前，先从钉钉拉取该会话最新消息作为上下文（更完整的对话历史）。关闭则只用插件本地收到的消息。'),

  remoteContextLimit: Schema.number()
    .min(0)
    .max(30)
    .default(10)
    .description('从钉钉拉取的历史消息条数（默认 10 条最新消息）。0 表示不拉取。'),

  imageRecognition: Schema.boolean()
    .default(true)
    .description('识别消息里的图片：自动下载图片，并在模型支持视觉时一并交给模型分析（需模型本身支持图片输入）。'),

  imageMax: Schema.number()
    .min(1)
    .max(4)
    .default(2)
    .description('单条消息最多下载并分析几张图片。'),

  replyPrefix: Schema.string()
    .default('')
    .description('自动回复正文前缀，例如「[AI] 」。留空表示不加。'),

  groupReplyAt: Schema.boolean()
    .default(true)
    .description(
      '群 @ 消息回复时，先在正文里 @ 回发送人，保证「谁 @ 我，我就 @ 谁」。关闭后群回复只引用发送人的话、不再 @ 他。',
    ),

  multiSend: Schema.boolean()
    .default(true)
    .description(
      '允许一次回复拆成多条消息依次发出（例如对方说「给我发 10 条消息试试」）。关闭后永远只发一条，多条内容会用换行合成一条。',
    ),

  multiSendMax: Schema.number()
    .min(1)
    .max(10)
    .default(5)
    .description('一次最多连续发几条消息（1–10，默认 5）。模型最多拆这么多条，人工输入按换行拆分也受此限制。'),

  multiSendDelayMs: Schema.number()
    .min(100)
    .max(5000)
    .default(600)
    .description('连续发送多条消息时，两条之间的间隔毫秒数（100–5000，默认 600）。间隔太小容易被钉钉限频。'),

  notifyModal: Schema.boolean()
    .default(false)
    .description('需要人工确认回复时，是否在 DSH 主界面弹提示框。默认关闭：收件箱与侧边栏徽标已足够提示，弹框容易打断当前工作。'),

  maxInbox: Schema.number()
    .min(20)
    .max(500)
    .default(120)
    .description('页面最多保留的消息条数，超出后丢弃最旧的记录。'),

  suggestProvider: Schema.string()
    .default('')
    .description('生成建议回复所用的模型服务（provider）。留空表示使用 DSH 当前默认模型。'),

  suggestModel: Schema.string()
    .default('')
    .description('生成建议回复所用的模型名。留空表示跟随 DSH 当前默认模型。'),

  suggestReasoningEffort: Schema.string()
    .default('')
    .description('推理强度（可选：low / medium / high）。留空使用模型默认值。'),

  suggestTimeoutMs: Schema.number()
    .min(5000)
    .max(180000)
    .default(30000)
    .description('单次生成建议回复的超时时间（毫秒）。'),

  dryRun: Schema.boolean()
    .default(false)
    .description('演练模式：只预览将要发送的内容（dws --dry-run），不会真正把消息发到钉钉。用于联调与演示。'),

  loginMode: Schema.string()
    .default('loopback')
    .description(
      '钉钉授权方式。loopback（默认）= 本机浏览器授权，点开授权页扫码即可，不需要输入任何授权码；device = 设备流，显示二维码 + 授权码，适合无浏览器的远程环境。',
    ),

  loginReset: Schema.boolean()
    .default(true)
    .description(
      '每次授权前先退出已登录的组织（dws auth logout），只保留本次新授权的组织，避免重复授权累积出多个被监听的组织。设为 false 则保留已有登录、只追加新组织。',
    ),

  workspaceId: Schema.string()
    .default('')
    .description('绑定的 DSH 工作区 id。agent 在该目录只读查资料；留空则无法生成建议。'),

  workspaceRules: Schema.array(
    Schema.object({
      keywords: Schema.array(Schema.string()).default([]).description('关键词列表；消息正文包含其中任意一个即命中（不区分大小写）。'),
      workspaceId: Schema.string().default('').description('命中后让 agent 读取的工作区 id。'),
      note: Schema.string().default('').description('备注，仅用于界面上区分这条规则的用途。'),
    }),
  )
    .default([])
    .description(
      '关键词路由规则：消息命中关键词时改读指定工作区；未命中时仍用上面绑定的默认工作区。多条规则同时命中时按下面的顺序取第一条，把更具体的规则排前面。中文关键词按子串匹配；英文/数字关键词按整词匹配（os 命中「os-contract」「OS系统」，但不命中 localhost、macOS、POS）。',
    ),

  dshCliPath: Schema.string()
    .default('')
    .description('dsh 可执行文件路径；留空自动探测。生成回复通过 dsh 子进程完成。'),

  agentProfile: Schema.string()
    .default('headless')
    .description('headless agent 使用的 DSH profile。'),

  agentReadOnly: Schema.boolean()
    .default(true)
    .description('agent 只读（不建议关闭）。关闭后子进程可以修改绑定工作区里的文件。'),

  agentProvider: Schema.string()
    .default('')
    .description('生成回复用的 provider；留空跟随 DSH 当前默认模型。'),

  agentModel: Schema.string()
    .default('')
    .description('生成回复用的 model；留空跟随 DSH 当前默认模型。'),

  agentReasoningEffort: Schema.string()
    .default('')
    .description('推理档位 low / medium / high / max；留空使用模型默认值。'),

  agentTimeoutSeconds: Schema.number()
    .min(30)
    .max(900)
    .step(10)
    .default(300)
    .description('单次生成超时（秒）。读代码通常需要 30–180 秒。'),

  persona: Schema.string()
    .default('语气自然、简洁，像本人在手机上随手回复。')
    .description('口吻与查资料规则的补充说明。'),

  replyMarker: Schema.string()
    .default('')
    .description('正文末尾的文字标识，留空则不加；钉钉原生 AI 角标由发送参数控制，与此无关。'),

  answerScope: Schema.string()
    .default('与本工作区相关的业务问题：代码、接口、配置、需求、缺陷、部署、文档。')
    .description('回答范围：只对范围内的业务问题起草建议，范围外的话题与闲聊不起草。'),

  skipChat: Schema.boolean()
    .default(true)
    .description('开启轻量分类：闲聊与范围外消息不进 agent，省下 60 秒生成时间。'),

  classifyProvider: Schema.string()
    .default('')
    .description('分类用的 provider；留空跟随 DSH 当前默认模型。'),

  classifyModel: Schema.string()
    .default('')
    .description('分类用的模型；留空跟随默认模型，建议指定一个快的小模型。'),

  mutedSenders: Schema.array(
    Schema.union([
      Schema.string(),
      Schema.object({ id: Schema.string().required(), name: Schema.string().default('') }),
    ]),
  )
    .default([])
    .description('不回复名单：{id,name} 或字符串。名单里的发送人只记录、不生成建议。'),

  autoSendSenders: Schema.array(
    Schema.union([
      Schema.string(),
      Schema.object({ id: Schema.string().required(), name: Schema.string().default('') }),
    ]),
  )
    .default([])
    .description('自动发送名单：{id,name} 或字符串。这些发送人的建议置信度达标就直接发出，其余一律等你确认。'),

  blockedWords: Schema.array(Schema.string())
    .default([])
    .description('出站时替换为 *** 的词。'),

  globalThreshold: Schema.boolean()
    .default(false)
    .description('切换为全局阈值模式：所有发送人只要置信度 ≥ minConfidence 就自动发送。默认关闭，只对 autoSendSenders 白名单生效。'),

  replyChannel: Schema.string()
    .default('headless')
    .description('起草通道。headless = 走 dsh 子进程读工作区（默认）；inline = 宿主进程内直调模型，快但看不到工作区。'),
})
