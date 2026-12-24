/**
 * 出站护栏：agent 读了工作区，回复里可能带出代码块、文件路径、内网地址。
 * 发送前统一处理，只放行能直接发给对方的文本。
 */

const PATH_PATTERN = /(?:\/[\w.\-]+){2,}|[A-Za-z]:\\[^\s|]+/g
const URL_PATTERN = /https?:\/\/(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|[a-z0-9.\-]*?(?:intra|internal|local|corp)[a-z0-9.\-]*)[^\s)]*/gi
const INTERNAL_HOST = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g

/**
 * 清洗一条回复：
 *  - 去掉 ``` 代码围栏标记，围栏内的文字保留为普通段落
 *  - 去掉行内代码的反引号
 *  - 文件路径 / 内网 URL / 内网 IP 抹成占位
 *  - 压缩多余空行
 * 返回 { text, changed, hits }，hits 用于审计。
 */
export function sanitizeReply(raw, { maxChars = 1500, stripCodeBlocks = true, redactPaths = true, redactInternalUrls = true, blockedWords = [] } = {}) {
  let text = String(raw ?? '')
  const hits = []

  if (stripCodeBlocks) {
    text = text.replace(/```[a-zA-Z0-9]*\n?([\s\S]*?)```/g, (_, body) => {
      hits.push('code-block')
      return String(body)
    })
    text = text.replace(/`([^`\n]+)`/g, (_, body) => {
      hits.push('inline-code')
      return String(body)
    })
  }

  if (redactInternalUrls) {
    text = text.replace(URL_PATTERN, () => {
      hits.push('internal-url')
      return '[链接]'
    })
    text = text.replace(INTERNAL_HOST, () => {
      hits.push('internal-ip')
      return '[内网地址]'
    })
  }

  // 公网 URL 里有 `/a/b` 这种段落，会被下面的路径规则当成目录吃掉。
  // 先把它们换成占位符藏起来，抹完路径再原样还回去——内网 URL 在上面一步已经变成 [链接] 了，
  // 所以这里留下的一定是允许外发的公网链接。
  const keptUrls = []
  if (redactPaths) {
    text = text.replace(/https?:\/\/[^\s)）]+/g, (match) => {
      keptUrls.push(match)
      return `\u0000KEEPURL${keptUrls.length - 1}\u0000`
    })
  }

  if (redactPaths) {
    text = text.replace(PATH_PATTERN, () => {
      // 中文/含空格的句子不会被误伤：路径至少要有两级目录
      hits.push('path')
      return '[路径]'
    })
  }

  for (let index = 0; index < keptUrls.length; index += 1) {
    text = text.split(`\u0000KEEPURL${index}\u0000`).join(keptUrls[index])
  }

  for (const word of Array.isArray(blockedWords) ? blockedWords : []) {
    const target = String(word ?? '').trim()
    if (target === '') continue
    if (text.includes(target)) {
      hits.push(`blocked-word:${target}`)
      text = text.split(target).join('***')
    }
  }

  text = text
    .split('\n')
    .map((line) => line.replace(/\s+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  if (text.length > maxChars) {
    hits.push('truncated')
    text = `${text.slice(0, maxChars).replace(/\s+\S*$/, '')}…`
  }

  return { text, changed: hits.length > 0, hits }
}

/** 组装最终发送的正文：群 @ 前缀 + 正文 + 出站标识。 */
export function composeReplyBody({ record, text, replyPrefix = '', replyMarker = '', atSender = false }) {
  let body = String(text ?? '').trim()
  if (body === '') return ''
  const prefix = String(replyPrefix ?? '').trim()
  if (prefix !== '') body = `${prefix} ${body}`
  const at = atSender && record && record.kind === 'group' && record.senderId ? `<@${String(record.senderId)}> ` : ''
  const marker = String(replyMarker ?? '').trim()
  const tail = marker !== '' ? `\n\n${marker}` : ''
  return `${at}${body}${tail}`
}

const MD_HEADING = /^[ \t]*#{1,6}[ \t]+/gm
const MD_BULLET = /^[ \t]*[*+•·][ \t]+/gm
const MD_ORDERED = /^[ \t]*(\d+)[.)][ \t]+/gm

/**
 * Markdown 归一化（在 sanitizeReply 之后做）：
 * 钉钉能渲染 Markdown，所以**保留**记号，只统一写法让渲染稳定：
 *   - 标题统一成三级（钉钉里 ### 最稳）
 *   - 列表符号统一成 "- "（* / • 混用容易有渲染差异）
 *   - 有序列表 1) → 1.
 *   - 压缩多余空行、去行尾空格
 * 表格不在这里处理：钉钉 Markdown 不支持表格，提示词已禁止。
 */
export function normalizeMarkdown(raw) {
  let out = String(raw ?? '').replace(/\r\n?/g, '\n')
  if (out.trim() === '') return ''
  out = out
    .replace(MD_HEADING, '### ')
    .replace(MD_BULLET, '- ')
    .replace(MD_ORDERED, '$1. ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
  return out.trim()
}
