/**
 * 钉钉事件的「发送人身份」解析（纯函数，便于单测）。
 *
 * 从智答 1.0 的 src/host/events.js 原样移植了机器人 / 应用号判定这一段：
 * 1.0 有、2.0 漏了，后果是应用号（如「小测同学」、AI听记助手）发来的消息被当成真人，
 * 白跑一次 30–180 秒的 headless 生成。
 *
 * 名单匹配不在这里另造一套规则：直接复用 service.js 的 senderListHas，
 * 保证「不回复名单」只有一处匹配逻辑（带 senderId 时按 id 精确匹配，避免同名误伤）。
 */
import { senderListHas, normalizeSenderList, DEFAULT_MUTED_SENDERS } from './service.js'

/**
 * 读钉钉官方的发送人类型（robot / user）。
 * 字段可能在顶层、data 对象里，或 data 是 JSON 字符串。
 */
export function readSenderType(event) {
  let data = event?.data
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data)
    } catch {
      data = null
    }
  }
  const raw = event?.senderType ?? event?.sender_type ?? data?.senderType ?? data?.sender_type ?? ''
  return String(raw).trim().toLowerCase()
}

/**
 * 读消息类型（interactiveCard / text / markdown / image / link / reply …）。
 * 和 senderType 一样可能在顶层或 data 里。
 */
export function readMsgType(event) {
  let data = event?.data
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data)
    } catch {
      data = null
    }
  }
  const raw = event?.msgType ?? event?.msg_type ?? event?.messageType ?? data?.msgType ?? data?.msg_type ?? data?.messageType ?? ''
  return String(raw).trim().toLowerCase()
}

/**
 * 自动判定：这条消息是不是机器人 / 应用号发来的。三条规则任一命中即算：
 *   1. senderType = robot / bot / app
 *   2. 带 robotCode
 *   3. senderType=user 但 msgType=interactiveCard
 *      —— 钉钉官方服务号（AI听记助手、AI办公研究所、钉钉电话…）的 senderType 是 user，
 *        但它们只发卡片；实测真人 40 条里 0 条卡片，所以这条安全。
 * 读不到就当真人。
 */
export function detectBot(event) {
  const type = readSenderType(event)
  if (type === 'robot' || type === 'bot' || type === 'app') {
    return { hit: true, reason: `senderType=${type}` }
  }
  let data = event?.data
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data)
    } catch {
      data = null
    }
  }
  if (event?.robotCode || event?.robot_code || data?.robotCode || data?.robot_code) {
    return { hit: true, reason: 'robotCode' }
  }
  if (readMsgType(event) === 'interactivecard' && (type === 'user' || type === '')) {
    return { hit: true, reason: '服务号卡片' }
  }
  return { hit: false, reason: '' }
}

/**
 * 判断一条消息的发送人是否在「不回复名单」里。
 * 匹配规则只有一套：service.js 的 senderListHas（带 senderId 时按 id 精确匹配）。
 * 空名单等于不过滤。
 * @returns {{hit:boolean, reason:string}}
 */
export function isMutedSender(sender, senderId, list = DEFAULT_MUTED_SENDERS) {
  // 名单项可能是纯字符串（DEFAULT_MUTED_SENDERS、旧配置、手输）：先按 service.js 的归一化规则
  // 统一成 { id, name }，再交给唯一的匹配函数 senderListHas，不另造第二套规则。
  const found = senderListHas(normalizeSenderList(list), sender, senderId)
  if (!found.hit) return { hit: false, reason: '' }
  const item = found.item
  // 归一化后 item 一定是 { id, name }；仍做一次防御，保证总能给出可显示的原因。
  const reason = String(item !== null && typeof item === 'object' ? item.name || item.id || '' : item ?? '')
  return { hit: true, reason }
}

/**
 * 综合判定：两层并存。
 *   1. 官方字段自动判定（senderType=robot / robotCode / 服务号卡片）
 *   2. 不回复名单（按名字或 senderId 精确匹配）
 * 机器人与名单两种原因分开记录，机器人优先。
 * @returns {{hit:boolean, reason:string}}
 */
export function shouldSkip(event, sender, senderId, list) {
  const auto = detectBot(event)
  if (auto.hit) return auto
  const muted = isMutedSender(sender, senderId, list)
  if (muted.hit) return { hit: true, reason: `名单：${muted.reason}` }
  return { hit: false, reason: '' }
}
