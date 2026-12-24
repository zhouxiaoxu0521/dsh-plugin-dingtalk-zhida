/**
 * 从 DSH 的 `$DSH_HOME/.credentials.yaml` 取出「形状像环境变量」的凭据键值。
 *
 * 为什么需要它：headless 子进程里 `credentials` / `authorization` 两个插件是被禁用的
 * （dsh-headless 的 bundle patch 明确写「one-shot jobs use launch-time credentials
 * instead of the interactive store」），而桌面版的 API Key 存在 .credentials.yaml 的
 * refs 段里，子进程看不到，会报 MISSING_CREDENTIAL。这里把 refs 里的 KEY: VALUE 解析
 * 出来，spawn 时作为子进程环境变量注入——只在内存里转发，不落盘、不打日志。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ENV_NAME = /^[A-Z][A-Z0-9_]*$/

export function credentialsPath(env = process.env) {
  return path.join(env.DSH_HOME || path.join(os.homedir(), '.dsh'), '.credentials.yaml')
}

/** 解析 refs 段：只收单行、非引号块的条目，records 段一律跳过。 */
export function parseCredentialRefs(text) {
  const out = {}
  let inRefs = false
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (line.trim() === '' || line.trim().startsWith('#')) continue

    if (!/^\s/.test(line)) {
      inRefs = /^refs:\s*$/.test(line.trim())
      continue
    }
    if (!inRefs) continue

    const match = line.match(/^\s+([A-Za-z0-9_]+):\s*(.*)$/)
    if (!match) continue
    const key = match[1]
    let value = match[2].trim()
    if (!ENV_NAME.test(key)) continue
    if (value === '' || value === '|' || value === '>' || value === '[]' || value === '{}') continue
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (value === '') continue
    out[key] = value
  }
  return out
}

/** 读文件并按 mtime 缓存；任何失败都返回空对象，不让凭据问题阻断插件挂载。 */
export function readCredentialEnv(file, cache = {}) {
  try {
    const stat = fs.statSync(file)
    if (cache.at === stat.mtimeMs && cache.value) return cache.value
    const env = parseCredentialRefs(fs.readFileSync(file, 'utf8'))
    cache.at = stat.mtimeMs
    cache.value = env
    return env
  } catch {
    return {}
  }
}
