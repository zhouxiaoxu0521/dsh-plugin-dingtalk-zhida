/**
 * 轻量分类器：判断一条消息要不要起草建议。
 *
 * 不读工作区，只做一次极短的模型调用，输出三分类：
 *   business  — 在「回答范围」内的业务问题，需要进 headless 读代码/查资料
 *   chat      — 寒暄、表情、无信息量的回复（哈哈哈 / 好的 / 收到）
 *   off-topic — 范围外（私人话题、其他项目、广告等）
 *
 * 走和 headless 同一个 dsh 子进程通道（凭据、profile 都已打通），但 prompt 很短，
 * 实测几秒内返回。分类失败一律当 business，宁可多花 60 秒也不漏掉该回的。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { credentialsPath, readCredentialEnv } from './credentials.js'
import { resolveDshPath } from './agent.js'

const DEFAULT_SCOPE = '与本工作区相关的业务问题：代码、接口、配置、需求、缺陷、部署、文档。'

export const CLASSIFY_SYSTEM = `你是钉钉消息的分类器。只输出一个 JSON 对象，不加任何解释：
{"scope":"business|chat|off-topic","reason":"不超过 15 字"}

判定标准：
- business：与「回答范围」描述相关的业务问题、请求、确认，需要查代码/文档才能答好。
- chat：寒暄、表情、纯情绪（哈哈哈、好的、收到、人呢、在吗）、对上一条的简单回应。
- off-topic：与「回答范围」无关的话题：私人生活、其他项目、群发通知、广告、玩笑。
拿不准时选 business。`

export function buildClassifyPrompt({ text, scope, history = [] }) {
  const lines = []
  // headless 走 stdin，没有独立 system 字段：把规则放在最前面
  lines.push(CLASSIFY_SYSTEM)
  lines.push('')
  lines.push(`回答范围：${scope || DEFAULT_SCOPE}`)
  if (history.length > 0) {
    lines.push('')
    lines.push('同一来源最近几条（从旧到新）：')
    for (const item of history.slice(-4)) {
      const who = item.direction === 'out' ? '我' : item.sender || '对方'
      lines.push(`- ${who}：${String(item.text || '').replace(/\s*\n\s*/g, ' ').slice(0, 200)}`)
    }
  }
  lines.push('')
  lines.push('待分类的消息：')
  lines.push(String(text || '').slice(0, 2000))
  lines.push('')
  lines.push('只输出 JSON。')
  return lines.join('\n')
}

export function parseClassify(text) {
  const source = String(text || '')
  // 模型偶尔会加解释文字或代码围栏，把所有 {...} 片段都试一遍
  const candidates = []
  const stripped = source.replace(/```(?:json)?/gi, '')
  const first = stripped.indexOf('{')
  const last = stripped.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(stripped.slice(first, last + 1))
  for (const m of stripped.matchAll(/\{[^{}]*\}/g)) candidates.push(m[0])
  // final.text 可能是二次编码的 JSON 字符串
  try {
    const outer = JSON.parse(source)
    if (outer && typeof outer.text === 'string') {
      const inner = outer.text.replace(/```(?:json)?/gi, '')
      const i = inner.indexOf('{'), j = inner.lastIndexOf('}')
      if (i >= 0 && j > i) candidates.push(inner.slice(i, j + 1))
    }
  } catch { /* 不是 JSON 外壳 */ }
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c)
      const scope = String(parsed.scope || '').toLowerCase().trim()
      if (scope === 'business' || scope === 'chat' || scope === 'off-topic') {
        return { scope, reason: String(parsed.reason || '').slice(0, 40) }
      }
    } catch { /* 下一个候选 */ }
  }
  return null
}

/**
 * 创建分类器。返回 { classify({text, scope, history}) → Promise<{ok, scope, reason, elapsedMs}> }
 */
export function createClassifier({ dshPath = '', profile = 'headless', timeoutSeconds = 40 } = {}) {
  const cli = resolveDshPath(dshPath)
  const credentialCache = {}
  const credentialFile = credentialsPath()

  function env() {
    const e = { ...process.env }
    for (const [key, value] of Object.entries(readCredentialEnv(credentialFile, credentialCache))) {
      if (e[key] === undefined) e[key] = value
    }
    e.DSH_PERMISSION_MODE = 'read-only'
    return e
  }

  function runOnce(prompt) {
    return new Promise((resolve) => {
      let child
      try {
        child = spawn(cli, ['--profile', profile, '--json', '--'], { cwd: os_tmp(), env: env(), stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (err) {
        return resolve({ ok: false, error: err.message })
      }
      let stdout = ''
      let stderr = ''
      let settled = false
      const done = (r) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(r)
        }
      }
      const timer = setTimeout(() => {
        try { child.kill('SIGTERM') } catch { /* ignore */ }
        done({ ok: false, error: 'classify timeout' })
      }, Math.max(5, timeoutSeconds) * 1000)
      child.stdout.on('data', (d) => { stdout += d.toString() })
      child.stderr.on('data', (d) => { stderr += d.toString() })
      child.on('error', (err) => done({ ok: false, error: err.message }))
      child.on('close', (code) => {
        if (code !== 0) return done({ ok: false, error: stderr.trim().slice(0, 300) })
        done({ ok: true, stdout })
      })
      try {
        child.stdin.write(prompt)
        child.stdin.end()
      } catch (err) {
        done({ ok: false, error: err.message })
      }
    })
  }

  function extractFinal(stdout) {
    let text = ''
    let failure = ''
    for (const line of String(stdout || '').split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      let event
      try { event = JSON.parse(trimmed) } catch { continue }
      if (event?.type === 'final' && typeof event.text === 'string') text = event.text
      else if (event?.type === 'error' && typeof event.message === 'string') failure = event.message
    }
    return { text, failure }
  }

  return {
    async classify({ text, scope, history = [] }) {
      const startedAt = Date.now()
      const prompt = buildClassifyPrompt({ text, scope, history })
      const r = await runOnce(prompt)
      if (!r.ok) return { ok: false, scope: 'business', reason: r.error, elapsedMs: Date.now() - startedAt }
      const { text: out, failure } = extractFinal(r.stdout)
      if (failure) return { ok: false, scope: 'business', reason: failure, elapsedMs: Date.now() - startedAt }
      const parsed = parseClassify(out)
      if (!parsed) return { ok: false, scope: 'business', reason: 'unparsable', elapsedMs: Date.now() - startedAt }
      return { ok: true, ...parsed, elapsedMs: Date.now() - startedAt }
    },
  }
}

function os_tmp() {
  return process.env.TMPDIR || '/tmp'
}


/**
 * 进程内分类器：直接走宿主的 ctx.llm.stream()，不起子进程。
 * 1~2 秒返回，是 headless 分类器的 1/10。模型选择沿用 DSH 当前默认模型，
 * 也可以用 classifyProvider/classifyModel 指定。
 */
export function createLlmClassifier({ llm, selection, timeoutMs = 20000 }) {
  if (!llm || typeof llm.stream !== 'function' || !selection?.provider || !selection?.model) {
    return null
  }

  async function classify({ text, scope, history = [] }) {
    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const parts = []
    let failure = ''
    try {
      const options = {
        provider: selection.provider,
        model: selection.model,
        system: CLASSIFY_SYSTEM,
        messages: [{ role: 'user', content: [{ type: 'text', text: buildClassifyPrompt({ text, scope, history }) }] }],
        maxTokens: 120,
        temperature: 0,
        signal: controller.signal,
      }
      if (selection.reasoningEffort) options.reasoningEffort = selection.reasoningEffort
      for await (const chunk of llm.stream(options)) {
        if (!chunk) continue
        if (chunk.type === 'text-delta') parts.push(String(chunk.text ?? ''))
        else if (chunk.type === 'finish' && chunk.reason?.kind === 'failure') {
          failure = String(chunk.reason.failure?.message || chunk.reason.message || 'model failure')
        }
      }
    } catch (error) {
      failure = String(error?.message || error)
    } finally {
      clearTimeout(timer)
    }
    const elapsedMs = Date.now() - startedAt
    const out = parts.join('')
    if (failure && out.trim() === '') return { ok: false, scope: 'business', reason: failure, elapsedMs }
    const parsed = parseClassify(out)
    if (!parsed) return { ok: false, scope: 'business', reason: failure || 'unparsable', elapsedMs }
    return { ok: true, ...parsed, elapsedMs }
  }

  return { classify }
}

export { DEFAULT_SCOPE }
