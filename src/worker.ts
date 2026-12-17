import { exec, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  DetectedAgent,
  DetectedModel,
  HostEnvInfo,
  KickoffMode,
  LocalSkillPreview,
  ManagedSkillItem,
  RoleRoute,
  RoutingConfig,
  RuleItem,
  SkillsScanResult,
  SkillUpdateItem
} from './protocol'

const PLUGIN_VERSION = '1.0.0'
const STORAGE_KEY = 'agent_workbench_routing_v1'
const KNOWN_TARGETS_KEY = 'agent_workbench_known_skill_targets_v1'
const DISABLED_TARGETS_KEY = 'agent_workbench_disabled_skill_targets_v1'
const RULES_STORAGE_KEY = 'agent_workbench_rules_v1'
const DEFAULT_DEEP_ASK_ID = 'builtin_orca_deep_ask'
const USER_AGENT = 'orca-agent-workbench/1.0.0'

const ORCA_BUILTIN_SLUGS = new Set([
  'orca-cli',
  'orca-computer-use',
  'orca-per-workspace-env',
  'orchestration'
])

const APP_BUILTIN_SLUGS = new Set([
  'agy-customizations',
  'antigravity-guide',
  'conversations',
  'run-workflow',
  'swarm_monitor',
  'swarm_pane'
])

const EFFORT_ORDER = ['off', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const

const ANTIGRAVITY_FALLBACK_MODELS: DetectedModel[] = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'] },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
  { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
  { id: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', efforts: ['low', 'medium', 'high'] }
]

const LEGACY_ANTIGRAVITY_MODEL_MAP: Record<string, string> = {
  'gemini-neon': 'gemini-4-neon',
  'gemini-carbon': 'gemini-4-carbon',
  'gemini-hydrogen': 'gemini-4-hydrogen',
  'orchestrator-neon': 'gemini-pro-orchestrator-neon',
  'orchestrator-carbon': 'gemini-pro-orchestrator',
  'orchestrator-argon': 'gemini-pro-orchestrator-argon',
  'claude-opus-5.5': 'claude-opus-5-5',
  'claude-sonnet-5.5': 'claude-sonnet-5-5'
}

/* ==================== 基础工具函数 ==================== */

function toPlainJson<T>(val: T): T {
  return JSON.parse(JSON.stringify(val === undefined ? null : val)) as T
}

function buildExecEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  if (process.platform === 'win32') {
    const extra: string[] = []
    if (process.env.LOCALAPPDATA) {
      extra.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'orca', 'resources', 'bin'))
    }
    if (process.env.APPDATA) {
      extra.push(path.join(process.env.APPDATA, 'npm'))
    }
    const cur = env.Path || env.PATH || ''
    const merged = [...extra, cur].filter(Boolean).join(';')
    env.Path = merged
    env.PATH = merged
  }
  return env
}

function resolveOrcaBin(): string {
  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    const cand = path.join(localApp, 'Programs', 'orca', 'resources', 'bin', 'orca.exe')
    if (fs.existsSync(cand)) return `"${cand}"`
  }
  return 'orca'
}

function runShell(commandLine: string, timeoutMs = 8000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    exec(
      commandLine,
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: buildExecEnv() },
      (err, stdout, stderr) => {
        resolve({
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || '')
        })
      }
    )
  })
}

async function extractZipArchive(zipPath: string, extractDir: string): Promise<void> {
  fs.mkdirSync(extractDir, { recursive: true })
  if (process.platform === 'win32') {
    const ps = `Expand-Archive -Force -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}'`
    const r = await runShell(`powershell.exe -NoProfile -NonInteractive -Command "${ps}"`, 25_000)
    if (r.code !== 0) throw new Error(r.stderr.trim() || '解压 ZIP 失败')
  } else {
    const r = await runShell(`unzip -o "${zipPath.replace(/"/g, '\\"')}" -d "${extractDir.replace(/"/g, '\\"')}"`, 25_000)
    if (r.code !== 0) throw new Error(r.stderr.trim() || '解压 ZIP 失败')
  }
}

function copyDirDereferenced(srcDir: string, dstDir: string, excludeGit = false): void {
  let realSrc = srcDir
  try {
    if (fs.lstatSync(srcDir).isSymbolicLink()) realSrc = fs.realpathSync(srcDir)
  } catch { /* 按原路径复制 */ }
  fs.mkdirSync(dstDir, { recursive: true })
  fs.cpSync(realSrc, dstDir, {
    recursive: true,
    force: true,
    dereference: true,
    filter: excludeGit ? (src) => path.basename(src) !== '.git' : undefined
  })
}

function safeRealpath(p: string): string {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

function compareVersion(remote: string, local: string): number {
  const norm = (s: string) =>
    String(s || '0')
      .replace(/^v/i, '')
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map((n) => parseInt(n, 10) || 0)
  const a = norm(remote)
  const b = norm(local)
  const len = Math.max(a.length, b.length, 3)
  for (let i = 0; i < len; i++) {
    const va = a[i] || 0
    const vb = b[i] || 0
    if (va !== vb) return va > vb ? 1 : -1
  }
  return 0
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIdx = 0
  async function worker(): Promise<void> {
    while (nextIdx < items.length) {
      const i = nextIdx++
      results[i] = await fn(items[i])
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker())
  await Promise.all(workers)
  return results
}

function writeSystemClipboard(text: string): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    let cmd = ''
    let args: string[] = []
    if (process.platform === 'win32') {
      cmd = 'powershell.exe'
      args = [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $t = [Console]::In.ReadToEnd(); Set-Clipboard -Value $t'
      ]
    } else if (process.platform === 'darwin') {
      cmd = 'pbcopy'
      args = []
    } else {
      cmd = 'sh'
      args = ['-c', 'command -v wl-copy >/dev/null && wl-copy || xclip -selection clipboard']
    }

    try {
      const child = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true })
      let stderr = ''
      child.stderr?.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.on('error', (err) => resolve({ ok: false, error: err.message }))
      child.on('close', (code) => {
        if (code === 0) resolve({ ok: true })
        else resolve({ ok: false, error: stderr.trim() || `exit ${code}` })
      })
      child.stdin?.write(text, 'utf8')
      child.stdin?.end()
    } catch (err) {
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

/* ==================== 本机 Agent 与模型探测 ==================== */

function splitModelEffortSuffix(modelId: string, label?: string): { baseId: string; baseLabel: string; effort: string } {
  const m = /^(.*)-(low|medium|high|xhigh)$/i.exec(modelId.trim())
  if (!m) {
    return { baseId: modelId.trim(), baseLabel: (label || modelId).trim(), effort: '' }
  }
  const baseId = m[1]
  const effort = m[2].toLowerCase()
  const rawLabel = (label || baseId).trim()
  const baseLabel = rawLabel.replace(/\s*\((low|medium|high|xhigh)\)\s*$/i, '').trim() || baseId
  return { baseId, baseLabel, effort }
}

function collapseEffortSuffixedModels(items: DetectedModel[]): DetectedModel[] {
  const byId = new Map<string, DetectedModel>()
  const order: string[] = []
  for (const item of items) {
    const { baseId, baseLabel, effort } = splitModelEffortSuffix(item.id, item.label)
    let entry = byId.get(baseId)
    if (!entry) {
      entry = { id: baseId, label: baseLabel, efforts: Array.isArray(item.efforts) ? [...item.efforts] : [] }
      byId.set(baseId, entry)
      order.push(baseId)
    }
    if (effort && !entry.efforts!.includes(effort)) {
      entry.efforts!.push(effort)
    }
  }
  return order.map((id) => {
    const e = byId.get(id)!
    const sortedEfforts = (e.efforts || []).sort(
      (a, b) =>
        EFFORT_ORDER.indexOf(a as (typeof EFFORT_ORDER)[number]) -
        EFFORT_ORDER.indexOf(b as (typeof EFFORT_ORDER)[number])
    )
    return sortedEfforts.length > 0 ? { id: e.id, label: e.label, efforts: sortedEfforts } : { id: e.id, label: e.label }
  })
}

async function detectAntigravityModelsFallback(): Promise<DetectedModel[]> {
  const r = await runShell('agy models', 6000)
  if (r.code !== 0 || !r.stdout) return ANTIGRAVITY_FALLBACK_MODELS
  const out: DetectedModel[] = []
  const seen = new Set<string>()
  for (const line of r.stdout.split(/\r?\n/)) {
    const s = line.trim()
    if (!s || /^Fetching\b/i.test(s) || /^ERROR\b/i.test(s) || /^WARN\b/i.test(s)) continue
    const parts = s.split(/\t+/)
    const id = (parts[0] || '').trim()
    const label = (parts[1] || id).trim()
    if (!id || !/^[a-z0-9][a-z0-9._:/-]{1,80}$/i.test(id) || seen.has(id)) continue
    seen.add(id)
    out.push({ id, label })
  }
  return out.length > 0 ? collapseEffortSuffixedModels(out) : ANTIGRAVITY_FALLBACK_MODELS
}

function readCodexCachedModels(): DetectedModel[] {
  try {
    const cacheFile = path.join(os.homedir(), '.codex', 'models_cache.json')
    if (!fs.existsSync(cacheFile)) return []
    const raw = fs.readFileSync(cacheFile, 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw) as {
      models?: {
        slug?: string
        display_name?: string
        visibility?: string
        supported_reasoning_levels?: { effort?: string }[]
      }[]
    }
    if (!Array.isArray(parsed.models)) return []
    return parsed.models
      .filter((m) => m && m.slug && m.visibility !== 'hide')
      .map((m) => {
        const slug = String(m.slug)
        const display = m.display_name && m.display_name !== slug ? `${m.display_name} (${slug})` : slug
        const efforts = Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels.map((x) => String(x.effort || '')).filter(Boolean)
          : undefined
        return { id: slug, label: display, efforts }
      })
  } catch {
    return []
  }
}

function readOpenCodeConfigModels(): DetectedModel[] {
  const candidates = [
    path.join(os.homedir(), '.config', 'opencode', 'opencode.json'),
    path.join(os.homedir(), '.config', 'opencode', 'opencode.jsonc')
  ]
  const out: DetectedModel[] = []
  const seen = new Set<string>()
  for (const fp of candidates) {
    try {
      if (!fs.existsSync(fp)) continue
      const raw = fs
        .readFileSync(fp, 'utf8')
        .replace(/^\uFEFF/, '')
        .replace(/^\s*\/\/.*$/gm, '')
      const parsed = JSON.parse(raw) as {
        provider?: Record<string, { models?: Record<string, { name?: string }> }>
      }
      if (!parsed.provider || typeof parsed.provider !== 'object') continue
      for (const [prov, cfg] of Object.entries(parsed.provider)) {
        if (!cfg || !cfg.models || typeof cfg.models !== 'object') continue
        for (const [mid, mobj] of Object.entries(cfg.models)) {
          const fullId = `${prov}/${mid}`
          if (seen.has(fullId)) continue
          seen.add(fullId)
          const label = mobj && mobj.name ? `${mobj.name} (${fullId})` : fullId
          out.push({ id: fullId, label })
        }
      }
    } catch { /* ignore */ }
  }
  return out
}

async function detectModelsViaOrca(agentId: string): Promise<DetectedModel[]> {
  if (!/^[a-z0-9._-]+$/i.test(agentId)) return []
  const r = await runShell(`${resolveOrcaBin()} agent models --agent ${agentId} --json`, 12000)
  if (!r.stdout) return []
  try {
    const parsed = JSON.parse(r.stdout) as {
      ok?: boolean
      result?: {
        models?: {
          id?: string
          label?: string
          efforts?: ({ value?: string } | string)[]
        }[]
      }
    }
    if (!parsed.ok || !Array.isArray(parsed.result?.models)) return []
    const out: DetectedModel[] = []
    const seen = new Set<string>()
    for (const m of parsed.result.models) {
      const id = String(m?.id || '').trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      const label = String(m?.label || id).trim()
      const efforts = Array.isArray(m?.efforts)
        ? m.efforts
            .map((e) => (typeof e === 'string' ? e : String(e?.value || '')))
            .map((s) => s.trim())
            .filter(Boolean)
        : []
      out.push(efforts.length > 0 ? { id, label, efforts } : { id, label })
    }
    return agentId === 'antigravity' ? collapseEffortSuffixedModels(out) : out
  } catch {
    return []
  }
}

let envCache: { info: HostEnvInfo; at: number } | null = null

async function detectHostEnv(force = false): Promise<HostEnvInfo> {
  if (!force && envCache && Date.now() - envCache.at < 30_000) {
    return envCache.info
  }
  let agents: DetectedAgent[] = []
  const rAgents = await runShell(`${resolveOrcaBin()} agent installed --json`, 8000)
  if (rAgents.stdout) {
    try {
      const parsed = JSON.parse(rAgents.stdout) as {
        ok?: boolean
        result?: { agents?: { id: string; name: string; default?: boolean }[] }
      }
      if (parsed.ok && Array.isArray(parsed.result?.agents)) {
        agents = parsed.result.agents.map((a) => ({
          id: String(a.id),
          name: String(a.name || a.id),
          isDefault: Boolean(a.default)
        }))
      }
    } catch { /* ignore */ }
  }

  const modelsByAgent: Record<string, DetectedModel[]> = {}
  const liveEntries = await Promise.all(
    agents.map(async (a) => [a.id, await detectModelsViaOrca(a.id)] as const)
  )
  for (const [id, list] of liveEntries) {
    if (list.length > 0) modelsByAgent[id] = list
  }

  if (!modelsByAgent.antigravity || modelsByAgent.antigravity.length === 0) {
    modelsByAgent.antigravity = await detectAntigravityModelsFallback()
  }
  if (!modelsByAgent.codex || modelsByAgent.codex.length === 0) {
    const codexModels = readCodexCachedModels()
    if (codexModels.length > 0) modelsByAgent.codex = codexModels
  }
  if (agents.some((a) => a.id === 'opencode') && (!modelsByAgent.opencode || modelsByAgent.opencode.length === 0)) {
    const ocModels = readOpenCodeConfigModels()
    if (ocModels.length > 0) modelsByAgent.opencode = ocModels
  }

  const home = os.homedir()
  const addUnique = (list: DetectedModel[], seen: Set<string>, id: string, label?: string) => {
    const clean = String(id || '').trim()
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    list.push({ id: clean, label: label || clean })
  }

  // Claude 兜底探测
  if (!modelsByAgent.claude || modelsByAgent.claude.length === 0) {
    const claudeModels: DetectedModel[] = []
    const seen = new Set<string>()
    for (const fp of [path.join(home, '.claude', 'settings.json'), path.join(home, '.claude.json')]) {
      try {
        if (!fs.existsSync(fp)) continue
        const cfg = JSON.parse(fs.readFileSync(fp, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>
        if (typeof cfg?.model === 'string') addUnique(claudeModels, seen, cfg.model)
        if (typeof cfg?.defaultModel === 'string') addUnique(claudeModels, seen, cfg.defaultModel)
        const envObj = cfg?.env as Record<string, unknown> | undefined
        if (envObj && typeof envObj === 'object') {
          for (const key of [
            'ANTHROPIC_MODEL',
            'CLAUDE_MODEL',
            'ANTHROPIC_DEFAULT_SONNET_MODEL',
            'ANTHROPIC_DEFAULT_OPUS_MODEL',
            'ANTHROPIC_DEFAULT_HAIKU_MODEL'
          ]) {
            if (typeof envObj[key] === 'string') addUnique(claudeModels, seen, envObj[key] as string)
          }
        }
      } catch { /* ignore */ }
    }
    for (const [id, label] of [
      ['claude-sonnet-4-6', 'Claude Sonnet 4.6 (claude-sonnet-4-6)'],
      ['claude-opus-4-6', 'Claude Opus 4.6 (claude-opus-4-6)'],
      ['claude-haiku-4-5', 'Claude Haiku 4.5 (claude-haiku-4-5)']
    ]) addUnique(claudeModels, seen, id, label)
    modelsByAgent.claude = claudeModels
  }

  // Gemini CLI 兜底探测
  if (!modelsByAgent.gemini || modelsByAgent.gemini.length === 0) {
    const geminiModels: DetectedModel[] = []
    const seen = new Set<string>()
    try {
      const geminiSettings = path.join(home, '.gemini', 'settings.json')
      if (fs.existsSync(geminiSettings)) {
        const cfg = JSON.parse(fs.readFileSync(geminiSettings, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>
        if (typeof cfg?.model === 'string') addUnique(geminiModels, seen, cfg.model)
        else if (cfg?.model && typeof cfg.model === 'object') {
          const mObj = cfg.model as Record<string, unknown>
          if (typeof mObj.name === 'string') addUnique(geminiModels, seen, mObj.name)
          if (typeof mObj.default === 'string') addUnique(geminiModels, seen, mObj.default)
        }
        if (typeof cfg?.selectedModel === 'string') addUnique(geminiModels, seen, cfg.selectedModel)
      }
    } catch { /* ignore */ }
    for (const [id, label] of [
      ['gemini-2.5-pro', 'Gemini 2.5 Pro (gemini-2.5-pro)'],
      ['gemini-2.5-flash', 'Gemini 2.5 Flash (gemini-2.5-flash)']
    ]) addUnique(geminiModels, seen, id, label)
    modelsByAgent.gemini = geminiModels
  }

  // Kimi 兜底探测
  if (!modelsByAgent.kimi || modelsByAgent.kimi.length === 0) {
    const kimiModels: DetectedModel[] = []
    const seen = new Set<string>()
    try {
      const tomlPath = path.join(home, '.kimi', 'config.toml')
      if (fs.existsSync(tomlPath)) {
        const txt = fs.readFileSync(tomlPath, 'utf8')
        for (const m of txt.matchAll(/^\s*model\s*=\s*["']([^"']+)["']/gm)) addUnique(kimiModels, seen, m[1])
        for (const m of txt.matchAll(/^\s*\[models\.["']?([^"'\]]+)["']?\]/gm)) addUnique(kimiModels, seen, m[1])
      }
      const jsonPath = path.join(home, '.kimi', 'config.json')
      if (fs.existsSync(jsonPath)) {
        const cfg = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as { model?: unknown; models?: Record<string, unknown> }
        if (typeof cfg?.model === 'string') addUnique(kimiModels, seen, cfg.model)
        if (cfg?.models && typeof cfg.models === 'object') {
          for (const k of Object.keys(cfg.models)) addUnique(kimiModels, seen, k)
        }
      }
    } catch { /* ignore */ }
    for (const [id, label] of [
      ['kimi-k2-0711-preview', 'Kimi K2 (kimi-k2-0711-preview)'],
      ['kimi-k2-turbo-preview', 'Kimi K2 Turbo (kimi-k2-turbo-preview)'],
      ['kimi-latest', 'Kimi Latest (kimi-latest)']
    ]) addUnique(kimiModels, seen, id, label)
    modelsByAgent.kimi = kimiModels
  }

  // 额外 CLI Agent 探测（Cursor / Aider / Goose）
  const extraAgentSpecs: {
    id: string
    name: string
    bins: string[]
    fallback: [string, string][]
  }[] = [
    {
      id: 'cursor',
      name: 'Cursor',
      bins: ['cursor-agent', 'cursor'],
      fallback: [
        ['claude-sonnet-4-6', 'Claude Sonnet 4.6 (claude-sonnet-4-6)'],
        ['gpt-5', 'GPT-5 (gpt-5)'],
        ['gemini-2.5-pro', 'Gemini 2.5 Pro (gemini-2.5-pro)']
      ]
    },
    {
      id: 'aider',
      name: 'Aider',
      bins: ['aider'],
      fallback: [
        ['sonnet', 'Claude Sonnet (sonnet)'],
        ['gpt-4o', 'GPT-4o (gpt-4o)'],
        ['deepseek/deepseek-chat', 'DeepSeek Chat (deepseek/deepseek-chat)']
      ]
    },
    {
      id: 'goose',
      name: 'Goose',
      bins: ['goose'],
      fallback: [
        ['claude-sonnet-4-6', 'Claude Sonnet 4.6 (claude-sonnet-4-6)'],
        ['gpt-4o', 'GPT-4o (gpt-4o)']
      ]
    }
  ]

  const agentIds = new Set(agents.map((a) => a.id))
  const checkCmd = process.platform === 'win32' ? 'where' : 'which'
  for (const spec of extraAgentSpecs) {
    let present = agentIds.has(spec.id)
    if (!present) {
      for (const bin of spec.bins) {
        const r = await runShell(`${checkCmd} ${bin}`, 1500)
        if (r.code === 0 && r.stdout.trim()) {
          present = true
          break
        }
      }
    }
    if (present) {
      if (!agentIds.has(spec.id)) {
        agents.push({ id: spec.id, name: spec.name, isDefault: false })
        agentIds.add(spec.id)
      }
      if (!modelsByAgent[spec.id] || modelsByAgent[spec.id].length === 0) {
        modelsByAgent[spec.id] = spec.fallback.map(([id, label]) => ({ id, label }))
      }
    }
  }

  const info: HostEnvInfo = {
    agents,
    modelsByAgent,
    detectedAt: new Date().toISOString()
  }
  envCache = { info, at: Date.now() }
  return info
}

/* ==================== 路由配置与挂载模式持久化 ==================== */

function normalizeEffort(val: unknown): string {
  const s = String(val ?? '').trim()
  return s === '' ? 'auto' : s
}

function pickConcreteModel(env: HostEnvInfo, agent: string, prefer?: 'fast' | 'pro'): string {
  const list = env.modelsByAgent[agent] || []
  if (list.length === 0) return agent === 'antigravity' ? 'gemini-4-neon' : ''
  if (prefer === 'fast') {
    const hit = list.find((m) => /flash|mini|luna|hydrogen|haiku|lite/i.test(m.id))
    if (hit) return hit.id
  }
  if (prefer === 'pro') {
    const hit = list.find((m) => /neon|pro|astra|sol|sonnet|reasoner/i.test(m.id))
    if (hit) return hit.id
  }
  return list[0].id
}

function normalizeRoles(roles: RoleRoute[], env?: HostEnvInfo): RoleRoute[] {
  return roles
    .filter((r) => r && String(r.id) !== 'coordinator')
    .map((r) => {
      let model = String(r.model || '').trim()
      let effort = normalizeEffort(r.effort)
      if (r.agent === 'antigravity') {
        if (LEGACY_ANTIGRAVITY_MODEL_MAP[model]) model = LEGACY_ANTIGRAVITY_MODEL_MAP[model]
        const split = splitModelEffortSuffix(model)
        if (split.effort) {
          model = split.baseId
          if (effort === 'auto') effort = split.effort
        }
      }
      if ((!model || model === 'default') && env) {
        model = pickConcreteModel(env, r.agent, r.id === 'light' ? 'fast' : 'pro') || model
      }
      return {
        id: String(r.id),
        label: String(r.label),
        agent: String(r.agent),
        model,
        effort,
        enabled: r.enabled !== false
      }
    })
}

function normalizeKickoffModes(raw: unknown, legacyDeepBrief?: boolean): KickoffMode[] {
  const list = Array.isArray(raw) ? raw : []
  const cleaned: KickoffMode[] = []
  const seen = new Set<string>()
  let hasBuiltin = false

  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const id = String(rec.id || '').trim()
    if (!id || seen.has(id)) continue
    const kind = rec.kind === 'builtin' || rec.kind === 'skill' || rec.kind === 'custom' ? rec.kind : 'custom'
    if (id === DEFAULT_DEEP_ASK_ID || (kind === 'builtin' && rec.skillSlug === 'orca-deep-ask')) {
      hasBuiltin = true
      seen.add(DEFAULT_DEEP_ASK_ID)
      cleaned.push({
        id: DEFAULT_DEEP_ASK_ID,
        kind: 'builtin',
        title: '开局先做深度追问',
        hint: '先复述、每次只问 1 题、8-12 专业词重写、实证交付',
        enabled: Boolean(rec.enabled),
        skillSlug: 'orca-deep-ask'
      })
      continue
    }
    seen.add(id)
    const title = String(rec.title || '').trim() || (kind === 'skill' ? String(rec.skillSlug || '未命名 Skill') : '自定义提示词')
    const hint = String(rec.hint || '').trim()
    const skillSlug = typeof rec.skillSlug === 'string' ? rec.skillSlug.trim() : undefined
    const promptText = typeof rec.promptText === 'string' ? rec.promptText : undefined
    cleaned.push({
      id,
      kind,
      title,
      hint,
      enabled: Boolean(rec.enabled),
      ...(skillSlug ? { skillSlug } : {}),
      ...(promptText !== undefined ? { promptText } : {})
    })
  }

  if (!hasBuiltin) {
    cleaned.unshift({
      id: DEFAULT_DEEP_ASK_ID,
      kind: 'builtin',
      title: '开局先做深度追问',
      hint: '先复述、每次只问 1 题、8-12 专业词重写、实证交付',
      enabled: Boolean(legacyDeepBrief),
      skillSlug: 'orca-deep-ask'
    })
  }
  return cleaned
}

function buildPresetRoles(env: HostEnvInfo, presetId: 'balanced' | 'turbo' | 'economy'): RoleRoute[] {
  if (presetId === 'balanced') {
    return [
      { id: 'complex', label: '复杂任务 / 架构复核', agent: 'antigravity', model: 'gemini-4-neon', effort: 'low', enabled: true },
      { id: 'backend', label: '核心开发 / 工程实现', agent: 'antigravity', model: 'gemini-4-neon', effort: 'high', enabled: true },
      { id: 'medium', label: '局部实现 / 单元测试', agent: 'antigravity', model: 'gemini-4-neon', effort: 'low', enabled: true },
      { id: 'light', label: '普通检索 / 机械修改', agent: 'dsh', model: '["deepseek-official","deepseek-flash"]', effort: 'auto', enabled: true },
      { id: 'video', label: '视频生成', agent: 'antigravity', model: 'gemini-4-neon', effort: 'medium', enabled: true }
    ]
  }
  if (presetId === 'turbo') {
    return [
      { id: 'complex', label: '复杂任务 / 架构复核', agent: 'antigravity', model: 'gemini-4-carbon', effort: 'medium', enabled: true },
      { id: 'backend', label: '核心开发 / 工程实现', agent: 'antigravity', model: 'gemini-4-carbon', effort: 'high', enabled: true },
      { id: 'medium', label: '局部实现 / 单元测试', agent: 'antigravity', model: 'gemini-4-neon', effort: 'medium', enabled: true },
      { id: 'light', label: '普通检索 / 机械修改', agent: 'dsh', model: '["deepseek-official","deepseek-v4-pro"]', effort: 'auto', enabled: true },
      { id: 'video', label: '视频生成', agent: 'antigravity', model: 'gemini-4-carbon', effort: 'high', enabled: true }
    ]
  }
  const ids = env.agents.map((a) => a.id)
  const primary = env.agents.find((a) => a.isDefault)?.id || ids[0] || 'antigravity'
  const coder = ids.includes('codex') ? 'codex' : ids.includes('claude') ? 'claude' : primary
  const liteAgent = ids.includes('opencode') ? 'opencode' : ids.includes('dsh') ? 'dsh' : primary
  const primaryPro = pickConcreteModel(env, primary, 'pro') || 'gemini-4-neon'
  const primaryFast = pickConcreteModel(env, primary, 'fast') || primaryPro
  const coderPro = pickConcreteModel(env, coder, 'pro') || 'gpt-5'
  const litePro = pickConcreteModel(env, liteAgent, 'pro') || primaryPro
  const liteFast = pickConcreteModel(env, liteAgent, 'fast') || primaryFast
  return [
    { id: 'complex', label: '复杂任务 / 架构复核', agent: liteAgent, model: litePro, effort: 'auto', enabled: true },
    { id: 'backend', label: '核心开发 / 工程实现', agent: coder, model: coderPro, effort: coder === 'opencode' ? 'auto' : 'medium', enabled: true },
    { id: 'medium', label: '局部实现 / 单元测试', agent: liteAgent, model: liteFast, effort: 'auto', enabled: true },
    { id: 'light', label: '普通检索 / 机械修改', agent: liteAgent, model: liteFast, effort: 'auto', enabled: true },
    { id: 'video', label: '视频生成', agent: 'antigravity', model: 'gemini-4-neon', effort: 'low', enabled: true }
  ]
}

async function makeAdaptiveDefault(): Promise<RoutingConfig> {
  const env = await detectHostEnv()
  return {
    roles: buildPresetRoles(env, 'balanced'),
    presetId: 'balanced',
    deepBrief: false,
    kickoffModes: normalizeKickoffModes([], false),
    updatedAt: new Date().toISOString()
  }
}

async function loadConfig(orca: OrcaWorkerApi): Promise<RoutingConfig> {
  const env = await detectHostEnv()
  const savedRaw = await orca.storage.get(STORAGE_KEY)
  if (savedRaw && typeof savedRaw === 'object' && Array.isArray((savedRaw as RoutingConfig).roles)) {
    const raw = savedRaw as RoutingConfig
    const kickoffModes = normalizeKickoffModes(raw.kickoffModes, raw.deepBrief)
    const deepBrief = kickoffModes.some((m) => m.id === DEFAULT_DEEP_ASK_ID && m.enabled)
    const presetId = typeof raw.presetId === 'string' ? raw.presetId : 'custom'
    let roles = normalizeRoles(raw.roles, env)
    let migrated = false
    // 兼容 1.0.0 旧版预设：若仍使用内置预设且尚未包含视频生成角色，自动平滑升级为新版预设
    if ((presetId === 'balanced' || presetId === 'turbo' || presetId === 'economy') && !roles.some((r) => r.id === 'video')) {
      roles = buildPresetRoles(env, presetId)
      migrated = true
    }
    const cfg: RoutingConfig = {
      roles,
      presetId,
      deepBrief,
      kickoffModes,
      updatedAt: migrated ? new Date().toISOString() : (typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString())
    }
    if (migrated) {
      await orca.storage.set(STORAGE_KEY, cfg)
    }
    return cfg
  }
  const def = await makeAdaptiveDefault()
  await orca.storage.set(STORAGE_KEY, def)
  return def
}

/* ==================== 多端 Skill 扫描、同步与导入 ==================== */

interface SkillTargetRoot {
  name: string
  skillsDir: string
}

function getSkillTargetRoots(): SkillTargetRoot[] {
  const home = os.homedir()
  const roots: SkillTargetRoot[] = [
    { name: 'Agents 通用', skillsDir: path.join(home, '.agents', 'skills') },
    { name: 'Codex (Orca)', skillsDir: path.join(home, '.codex', 'skills') }
  ]

  const optionalRoots: { name: string; root: string; skillsSub: string }[] = [
    { name: 'Claude', root: path.join(home, '.claude'), skillsSub: 'skills' },
    { name: 'WorkBuddy', root: path.join(home, '.workbuddy'), skillsSub: 'skills' },
    { name: 'OpenCode (Orca)', root: path.join(home, '.config', 'opencode'), skillsSub: 'skills' },
    { name: 'Gemini', root: path.join(home, '.gemini', 'config'), skillsSub: 'skills' },
    { name: 'Cursor', root: path.join(home, '.cursor'), skillsSub: 'skills' },
    { name: 'Windsurf', root: path.join(home, '.codeium', 'windsurf'), skillsSub: 'skills' }
  ]
  const agyConfigRoot =
    process.platform === 'win32'
      ? process.env.APPDATA
        ? path.join(process.env.APPDATA, 'orca', 'antigravity-chat', 'config')
        : ''
      : process.platform === 'darwin'
        ? path.join(home, 'Library', 'Application Support', 'orca', 'antigravity-chat', 'config')
        : path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'orca', 'antigravity-chat', 'config')
  if (agyConfigRoot) {
    optionalRoots.push({
      name: 'Antigravity (Orca)',
      root: agyConfigRoot,
      skillsSub: 'skills'
    })
  }

  for (const opt of optionalRoots) {
    if (fs.existsSync(opt.root)) {
      roots.push({ name: opt.name, skillsDir: path.join(opt.root, opt.skillsSub) })
    }
  }
  return roots
}

function getSkillTargets(slug: string): { name: string; dir: string }[] {
  return getSkillTargetRoots().map((r) => ({ name: r.name, dir: path.join(r.skillsDir, slug) }))
}

function getActiveSkillTargets(slug: string, disabledNames: string[]): { name: string; dir: string }[] {
  return getSkillTargetRoots()
    .filter((r) => !disabledNames.includes(r.name))
    .map((r) => ({ name: r.name, dir: path.join(r.skillsDir, slug) }))
}

function isValidSkillDir(dir: string): boolean {
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false
    return fs.existsSync(path.join(dir, 'SKILL.md')) || fs.existsSync(path.join(dir, 'skill.md'))
  } catch {
    return false
  }
}

function parseFrontmatterField(fm: string, key: string): string {
  const lines = fm.split(/\r?\n/)
  const re = new RegExp(`^${key}:\\s*(.*)$`)
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i])
    if (!m) continue
    let val = m[1].trim()
    if (!val || /^[>|][-+]?$/.test(val)) {
      const parts: string[] = []
      for (let j = i + 1; j < lines.length; j++) {
        if (/^[a-zA-Z0-9_-]+:/.test(lines[j])) break
        const sub = lines[j].trim()
        if (sub) parts.push(sub)
      }
      val = parts.join(' ')
    }
    return val.replace(/^["']|["']$/g, '').trim()
  }
  return ''
}

function classifySkillOrigin(slug: string): {
  originTag: 'orca-builtin' | 'app-builtin' | 'user'
  isProtected: boolean
} {
  if (ORCA_BUILTIN_SLUGS.has(slug)) return { originTag: 'orca-builtin', isProtected: true }
  if (APP_BUILTIN_SLUGS.has(slug)) return { originTag: 'app-builtin', isProtected: true }
  return { originTag: 'user', isProtected: false }
}

function extractGithubRepoFromText(text: string): string {
  const s = String(text || '')
  const m = /(?:https?:\/\/|git@)github\.com[:/]([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)/i.exec(s)
  if (!m) return ''
  const owner = m[1]
  const repo = m[2].replace(/\.git$/i, '').replace(/[.,;:!?)\]"'>]+$/, '')
  if (!owner || !repo) return ''
  return `${owner}/${repo}`
}

function readGithubSourceFromDir(dir: string): { githubRepo: string; isGitRepo: boolean; localSha: string } {
  let githubRepo = ''
  let isGitRepo = false
  let localSha = ''

  const gitDir = path.join(dir, '.git')
  const gitConfig = path.join(gitDir, 'config')
  if (fs.existsSync(gitDir)) {
    isGitRepo = true
    if (fs.existsSync(gitConfig)) {
      try {
        const cfg = fs.readFileSync(gitConfig, 'utf8')
        const originSec = /\[remote\s+"origin"\]([\s\S]*?)(?:\r?\n\[|$)/.exec(cfg)
        const block = originSec ? originSec[1] : cfg
        const urlMatch = /^\s*url\s*=\s*(.+)$/m.exec(block)
        if (urlMatch) githubRepo = extractGithubRepoFromText(urlMatch[1].trim())
      } catch { /* ignore */ }
    }
  }

  for (const fname of ['.source.json', '.workbench-version.json']) {
    const fp = path.join(dir, fname)
    if (!fs.existsSync(fp)) continue
    try {
      const j = JSON.parse(fs.readFileSync(fp, 'utf8')) as Record<string, unknown>
      if (!githubRepo) {
        for (const k of ['repo', 'githubRepo', 'github', 'repository', 'url', 'source']) {
          const v = j[k]
          if (typeof v === 'string' && v.trim()) {
            const found =
              extractGithubRepoFromText(v) ||
              (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(v.trim()) ? v.trim() : '')
            if (found) {
              githubRepo = found
              break
            }
          }
        }
      }
      if (!localSha) {
        const sha = j.sha || j.commit || j.remoteSha
        if (typeof sha === 'string' && /^[0-9a-f]{7,40}$/i.test(sha.trim())) {
          localSha = sha.trim()
        }
      }
    } catch { /* ignore */ }
  }

  if (!githubRepo) {
    const mdPath = fs.existsSync(path.join(dir, 'SKILL.md')) ? path.join(dir, 'SKILL.md') : path.join(dir, 'skill.md')
    if (fs.existsSync(mdPath)) {
      try {
        const text = fs.readFileSync(mdPath, 'utf8').slice(0, 4000)
        githubRepo = extractGithubRepoFromText(text)
      } catch { /* ignore */ }
    }
  }

  return { githubRepo, isGitRepo, localSha }
}

async function getGitHeadSha(dir: string): Promise<string> {
  const r = await runShell(`git -C "${dir.replace(/"/g, '\\"')}" rev-parse HEAD`, 2500)
  if (r.code !== 0) return ''
  const sha = r.stdout.trim()
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : ''
}

async function checkGithubRemoteHead(repo: string): Promise<{ sha: string; zipUrl: string } | null> {
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repo)) return null
  try {
    const resp = await fetch(`https://api.github.com/repos/${repo}/commits/HEAD`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': USER_AGENT
      },
      signal: AbortSignal.timeout(5000)
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as { sha?: string }
    const sha = typeof data?.sha === 'string' ? data.sha.trim() : ''
    if (!sha) return null
    return {
      sha,
      zipUrl: `https://api.github.com/repos/${repo}/zipball/HEAD`
    }
  } catch {
    return null
  }
}

function readSkillMetaFromDir(dir: string): {
  title: string
  summary: string
  version: string
  lastUsedMs: number
  githubRepo: string
  isGitRepo: boolean
  localSha: string
} {
  let title = ''
  let summary = ''
  let version = ''
  let lastUsedMs = 0
  for (const vfName of ['.workbench-version.json', '.source.json']) {
    const vf = path.join(dir, vfName)
    if (fs.existsSync(vf)) {
      try {
        const j = JSON.parse(fs.readFileSync(vf, 'utf8')) as { version?: string }
        if (!version && j.version) version = String(j.version)
      } catch { /* ignore */ }
    }
  }
  const mdPath = fs.existsSync(path.join(dir, 'SKILL.md')) ? path.join(dir, 'SKILL.md') : path.join(dir, 'skill.md')
  if (fs.existsSync(mdPath)) {
    try {
      const st = fs.statSync(mdPath)
      lastUsedMs = Math.max(st.atimeMs || 0, st.mtimeMs || 0)
      const text = fs.readFileSync(mdPath, 'utf8').slice(0, 2000)
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
      if (fm) {
        const mName = parseFrontmatterField(fm[1], 'name')
        const mDesc = parseFrontmatterField(fm[1], 'description')
        if (mName) title = mName.slice(0, 60)
        if (mDesc) summary = mDesc.replace(/\s+/g, ' ').slice(0, 220)
      }
    } catch { /* ignore */ }
  }
  if (!lastUsedMs) {
    try {
      const st = fs.statSync(dir)
      lastUsedMs = Math.max(st.atimeMs || 0, st.mtimeMs || 0)
    } catch { /* ignore */ }
  }
  const gh = readGithubSourceFromDir(dir)
  return { title, summary, version, lastUsedMs, ...gh }
}

interface ScannedLocalSkill {
  presentIn: string[]
  version: string
  title: string
  summary: string
  sourceDir: string
  lastUsedMs: number
  githubRepo: string
  isGitRepo: boolean
  gitDir: string
  localSha: string
}

function scanLocalSkills(): Map<string, ScannedLocalSkill> {
  const roots = getSkillTargetRoots()
  const map = new Map<string, ScannedLocalSkill>()

  for (const r of roots) {
    if (!fs.existsSync(r.skillsDir)) continue
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(r.skillsDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of entries) {
      if (!ent.isDirectory() && !ent.isSymbolicLink()) continue
      if (ent.name.startsWith('.')) continue
      const full = path.join(r.skillsDir, ent.name)
      if (!isValidSkillDir(full)) continue

      const slug = ent.name
      const meta = readSkillMetaFromDir(full)
      const cur = map.get(slug)
      if (!cur) {
        map.set(slug, {
          presentIn: [r.name],
          version: meta.version || '1.0.0',
          title: meta.title || slug,
          summary: meta.summary || '',
          sourceDir: full,
          lastUsedMs: meta.lastUsedMs,
          githubRepo: meta.githubRepo,
          isGitRepo: meta.isGitRepo,
          gitDir: meta.isGitRepo ? full : '',
          localSha: meta.localSha
        })
      } else {
        if (!cur.presentIn.includes(r.name)) cur.presentIn.push(r.name)
        if (meta.lastUsedMs > cur.lastUsedMs) cur.lastUsedMs = meta.lastUsedMs
        if (meta.version && compareVersion(meta.version, cur.version) > 0) {
          cur.version = meta.version
          cur.sourceDir = full
        }
        if (!cur.summary && meta.summary) cur.summary = meta.summary
        if (!cur.githubRepo && meta.githubRepo) cur.githubRepo = meta.githubRepo
        if (!cur.isGitRepo && meta.isGitRepo) {
          cur.isGitRepo = true
          cur.gitDir = full
        }
        if (!cur.localSha && meta.localSha) cur.localSha = meta.localSha
      }
    }
  }
  return map
}

function scanReadonlyBuiltinSkills(): {
  slug: string
  title: string
  summary: string
  sourceDir: string
  originTag: 'codex-builtin' | 'antigravity-builtin'
  lastUsedMs: number
}[] {
  const home = os.homedir()
  const sources: { dir: string; tag: 'codex-builtin' | 'antigravity-builtin' }[] = [
    { dir: path.join(home, '.codex', 'skills', '.system'), tag: 'codex-builtin' },
    { dir: path.join(home, '.gemini', 'antigravity-cli', 'builtin', 'skills'), tag: 'antigravity-builtin' }
  ]
  const out: {
    slug: string
    title: string
    summary: string
    sourceDir: string
    originTag: 'codex-builtin' | 'antigravity-builtin'
    lastUsedMs: number
  }[] = []
  for (const s of sources) {
    if (!fs.existsSync(s.dir)) continue
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(s.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of entries) {
      if (!ent.isDirectory() && !ent.isSymbolicLink()) continue
      if (ent.name.startsWith('.')) continue
      const full = path.join(s.dir, ent.name)
      if (!isValidSkillDir(full)) continue
      const meta = readSkillMetaFromDir(full)
      out.push({
        slug: ent.name,
        title: meta.title || ent.name,
        summary: meta.summary || '',
        sourceDir: full,
        originTag: s.tag,
        lastUsedMs: meta.lastUsedMs
      })
    }
  }
  return out
}

function extractSkillPromptPreview(skillDir: string, fallbackSummary: string): { previewLines: string[]; rawSnippet: string } {
  const mdPath = fs.existsSync(path.join(skillDir, 'SKILL.md'))
    ? path.join(skillDir, 'SKILL.md')
    : path.join(skillDir, 'skill.md')
  if (!fs.existsSync(mdPath)) {
    const lines = fallbackSummary ? [fallbackSummary] : []
    return { previewLines: lines, rawSnippet: fallbackSummary || '' }
  }
  try {
    const raw = fs.readFileSync(mdPath, 'utf8').replace(/\r\n/g, '\n')
    const body = raw.replace(/^---\n[\s\S]*?\n---\n*/, '').trim()
    const lines = body.split('\n')
    const numbered: string[] = []
    const bullets: string[] = []
    for (const ln of lines) {
      const t = ln.trim()
      if (!t || t.startsWith('#') || t.startsWith('```') || t.startsWith('---') || t.startsWith('|')) continue
      const clean = t.replace(/\*\*/g, '').replace(/`/g, '')
      if (/^\d+\.\s+/.test(clean)) {
        numbered.push(clean.replace(/^\d+\.\s+/, ''))
      } else if (/^[-*]\s+/.test(clean)) {
        bullets.push(clean.replace(/^[-*]\s+/, ''))
      }
      if (numbered.length >= 8) break
    }
    const chosen = (numbered.length >= 3 ? numbered : numbered.length > 0 ? numbered : bullets).slice(0, 8)
    const previewLines =
      chosen.length > 0 ? chosen : fallbackSummary ? [fallbackSummary] : ['已挂载本地 Skill（调用时由 Agent 读取完整 SKILL.md）']
    const rawSnippet = previewLines.map((l, i) => `${i + 1}. ${l}`).join('\n')
    return { previewLines, rawSnippet }
  } catch {
    const lines = fallbackSummary ? [fallbackSummary] : []
    return { previewLines: lines, rawSnippet: fallbackSummary || '' }
  }
}

function listLocalSkillPreviews(): LocalSkillPreview[] {
  const scanned = scanLocalSkills()
  const seen = new Set<string>()
  const out: LocalSkillPreview[] = []
  for (const [slug, info] of scanned.entries()) {
    seen.add(slug)
    const extracted = extractSkillPromptPreview(info.sourceDir, info.summary)
    out.push({
      slug,
      title: info.title || slug,
      summary: info.summary || '',
      previewLines: extracted.previewLines,
      rawSnippet: extracted.rawSnippet
    })
  }
  for (const b of scanReadonlyBuiltinSkills()) {
    if (seen.has(b.slug)) continue
    seen.add(b.slug)
    const extracted = extractSkillPromptPreview(b.sourceDir, b.summary)
    out.push({
      slug: b.slug,
      title: b.title || b.slug,
      summary: b.summary || '',
      previewLines: extracted.previewLines,
      rawSnippet: extracted.rawSnippet
    })
  }
  out.sort((a, b) => a.slug.localeCompare(b.slug))
  return out
}

async function getDisabledTargets(orca: OrcaWorkerApi): Promise<string[]> {
  try {
    const saved = await orca.storage.get(DISABLED_TARGETS_KEY)
    if (Array.isArray(saved)) return saved.map(String).filter(Boolean)
  } catch { /* ignore */ }
  return []
}

function syncLocalSkillToAll(slug: string, disabledNames: string[] = []): { ok: boolean; syncedCount?: number; error?: string } {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(slug)) return { ok: false, error: '非法 Skill 标识' }
  const allTargets = getSkillTargets(slug)
  const activeTargets = getActiveSkillTargets(slug, disabledNames)
  const source = activeTargets.find((t) => isValidSkillDir(t.dir)) || allTargets.find((t) => isValidSkillDir(t.dir))
  if (!source) return { ok: false, error: '未在本机找到该 Skill 源文件' }
  const sourceReal = safeRealpath(source.dir)
  try {
    let count = 0
    for (const t of activeTargets) {
      if (path.resolve(t.dir) === path.resolve(source.dir)) {
        count++
        continue
      }
      try {
        const lst = fs.lstatSync(t.dir)
        if (lst.isSymbolicLink()) {
          if (fs.existsSync(t.dir) && safeRealpath(t.dir) === sourceReal) {
            count++
            continue
          }
          fs.unlinkSync(t.dir)
        } else if (safeRealpath(t.dir) === sourceReal) {
          count++
          continue
        }
      } catch { /* 目标尚不存在 */ }
      copyDirDereferenced(source.dir, t.dir)
      count++
    }
    return { ok: true, syncedCount: count }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function syncAllMissingSkills(disabledNames: string[] = []) {
  try {
    const activeNames = getSkillTargetRoots()
      .filter((r) => !disabledNames.includes(r.name))
      .map((r) => r.name)
    const localMap = scanLocalSkills()
    let totalMissing = 0
    let fixed = 0
    const errors: { slug: string; error: string }[] = []
    for (const [slug, info] of localMap.entries()) {
      const coveredActive = activeNames.filter((n) => info.presentIn.includes(n)).length
      if (coveredActive < activeNames.length) {
        totalMissing++
        const r = syncLocalSkillToAll(slug, disabledNames)
        if (r.ok) fixed++
        else errors.push({ slug, error: r.error || '同步失败' })
      }
    }
    return {
      ok: errors.length === 0,
      totalMissing,
      fixedSkills: fixed,
      failedSkills: errors.length,
      errors,
      ...(errors.length > 0 ? { error: `${errors.length}/${totalMissing} 项补齐失败：${errors[0].slug} (${errors[0].error})` } : {})
    }
  } catch (err) {
    return {
      ok: false,
      totalMissing: 0,
      fixedSkills: 0,
      failedSkills: 0,
      errors: [],
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

function pruneDisabledTargetDirs(disabledNames: string[]): { ok: boolean; removedCount: number; error?: string } {
  if (!disabledNames.length) return { ok: true, removedCount: 0 }
  try {
    let removed = 0
    const roots = getSkillTargetRoots().filter((r) => disabledNames.includes(r.name))
    for (const r of roots) {
      if (!fs.existsSync(r.skillsDir)) continue
      for (const ent of fs.readdirSync(r.skillsDir, { withFileTypes: true })) {
        if (ent.name.startsWith('.')) continue
        const full = path.join(r.skillsDir, ent.name)
        if (isValidSkillDir(full)) {
          fs.rmSync(full, { recursive: true, force: true })
          removed++
        }
      }
    }
    return { ok: true, removedCount: removed }
  } catch (err) {
    return { ok: false, removedCount: 0, error: err instanceof Error ? err.message : String(err) }
  }
}

async function scanAllSkillsAndUpdates(orca: OrcaWorkerApi): Promise<SkillsScanResult> {
  const roots = getSkillTargetRoots()
  const allDetectedNames = roots.map((r) => r.name)
  const disabledTargets = await getDisabledTargets(orca)
  const syncedAgentNames = allDetectedNames.filter((n) => !disabledTargets.includes(n))

  let prevTargets: string[] = []
  try {
    const saved = await orca.storage.get(KNOWN_TARGETS_KEY)
    if (Array.isArray(saved)) prevTargets = saved.map(String)
  } catch { /* ignore */ }
  const newAgentsDetected =
    prevTargets.length > 0 ? syncedAgentNames.filter((n) => !prevTargets.includes(n)) : []
  if (JSON.stringify(prevTargets) !== JSON.stringify(syncedAgentNames)) {
    await orca.storage.set(KNOWN_TARGETS_KEY, syncedAgentNames).catch(() => {})
  }

  const localMap = scanLocalSkills()
  const fullMask = (1 << syncedAgentNames.length) - 1
  const skillUpdates: SkillUpdateItem[] = []
  const skillsCatalog: ManagedSkillItem[] = []
  const handledSlugs = new Set<string>()

  const localEntries = Array.from(localMap.entries())
  const ghCandidates = localEntries.filter(([, loc]) => Boolean(loc.githubRepo))
  const ghCheckResults = new Map<string, { localSha: string; remoteSha: string; zipUrl: string }>()

  if (ghCandidates.length > 0) {
    const ghTask = mapWithConcurrency(ghCandidates, 6, async ([slug, loc]) => {
      try {
        let localSha = loc.localSha
        if (!localSha && loc.isGitRepo && loc.gitDir) {
          localSha = await getGitHeadSha(loc.gitDir)
        }
        const remote = await checkGithubRemoteHead(loc.githubRepo)
        ghCheckResults.set(slug, {
          localSha,
          remoteSha: remote ? remote.sha : '',
          zipUrl: remote ? remote.zipUrl : `https://api.github.com/repos/${loc.githubRepo}/zipball/HEAD`
        })
      } catch { /* 单个仓库失败静默跳过 */ }
    })
    await Promise.race([ghTask, new Promise((resolve) => setTimeout(resolve, 4500))])
  }

  for (const [slug, loc] of localEntries) {
    handledSlugs.add(slug)
    let covMask = 0
    syncedAgentNames.forEach((n, idx) => {
      if (loc.presentIn.includes(n)) covMask |= 1 << idx
    })
    const hasMissing = syncedAgentNames.length > 0 && covMask !== fullMask
    const daysAgo = loc.lastUsedMs > 0 ? Math.max(0, Math.floor((Date.now() - loc.lastUsedMs) / 86_400_000)) : -1
    const cls = classifySkillOrigin(slug)

    const isGithub = Boolean(loc.githubRepo)
    const ghRes = ghCheckResults.get(slug)
    const localSha = ghRes?.localSha || loc.localSha || ''
    const remoteSha = ghRes?.remoteSha || ''
    const ghZipUrl = ghRes?.zipUrl || (isGithub ? `https://api.github.com/repos/${loc.githubRepo}/zipball/HEAD` : '')
    const hasGhUpdate = Boolean(
      isGithub &&
        remoteSha &&
        localSha &&
        !remoteSha.toLowerCase().startsWith(localSha.toLowerCase()) &&
        !localSha.toLowerCase().startsWith(remoteSha.toLowerCase())
    )

    if (hasGhUpdate) {
      skillUpdates.push({
        slug,
        title: loc.title || slug,
        localVersion: localSha.slice(0, 7),
        remoteVersion: remoteSha.slice(0, 7),
        zipUrl: ghZipUrl,
        hasUpdate: true,
        sourceType: 'github',
        githubRepo: loc.githubRepo,
        isGitRepo: loc.isGitRepo,
        remoteSha
      })
    }

    skillsCatalog.push({
      slug,
      title: loc.title || slug,
      desc: String(loc.summary || '').replace(/\s+/g, ' ').trim().slice(0, 220),
      sourceType: isGithub ? 'github' : 'local',
      githubRepo: loc.githubRepo || undefined,
      isGitRepo: loc.isGitRepo || undefined,
      localSha: localSha ? localSha.slice(0, 7) : undefined,
      remoteSha: remoteSha ? remoteSha.slice(0, 7) : undefined,
      originTag: cls.originTag,
      protected: cls.isProtected,
      daysAgo,
      localVersion: isGithub ? (localSha ? localSha.slice(0, 7) : loc.version) : loc.version,
      remoteVersion: isGithub ? (remoteSha ? remoteSha.slice(0, 7) : '') : '',
      zipUrl: ghZipUrl,
      covMask,
      status: hasGhUpdate ? 'update_available' : hasMissing ? 'missing_targets' : 'synced'
    })
  }

  // 只读软件内置 Skill（Codex / Antigravity）
  for (const b of scanReadonlyBuiltinSkills()) {
    if (handledSlugs.has(b.slug)) continue
    handledSlugs.add(b.slug)
    const daysAgo = b.lastUsedMs > 0 ? Math.max(0, Math.floor((Date.now() - b.lastUsedMs) / 86_400_000)) : -1
    skillsCatalog.push({
      slug: b.slug,
      title: b.title,
      desc: String(b.summary || '').replace(/\s+/g, ' ').trim().slice(0, 220),
      sourceType: 'local',
      originTag: b.originTag,
      protected: true,
      daysAgo,
      localVersion: '',
      remoteVersion: '',
      zipUrl: '',
      covMask: fullMask,
      status: 'synced'
    })
  }

  const rank: Record<ManagedSkillItem['status'], number> = {
    update_available: 0,
    missing_targets: 1,
    synced: 2
  }
  skillsCatalog.sort((a, b) => rank[a.status] - rank[b.status] || a.slug.localeCompare(b.slug))
  const totalMissingCount = skillsCatalog.filter((s) => s.status === 'missing_targets').length

  return {
    ok: true,
    localVersion: PLUGIN_VERSION,
    skillUpdates,
    skillsCatalog,
    syncedAgentNames,
    allDetectedNames,
    disabledTargets,
    newAgentsDetected,
    totalMissingCount,
    checkedAt: new Date().toISOString()
  }
}

async function downloadAndExtractZip(zipUrl: string, destDir: string, headers?: Record<string, string>): Promise<void> {
  const resp = await fetch(zipUrl, {
    headers: { 'User-Agent': USER_AGENT, ...(headers || {}) },
    signal: AbortSignal.timeout(25_000)
  })
  if (!resp.ok) throw new Error(`下载失败 HTTP ${resp.status}`)
  const buf = Buffer.from(await resp.arrayBuffer())
  if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error('下载的压缩包无效（非 ZIP）')
  const tmpZip = path.join(os.tmpdir(), `awb-upd-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`)
  const tmpExtract = path.join(os.tmpdir(), `awb-ext-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  fs.writeFileSync(tmpZip, buf)
  fs.mkdirSync(destDir, { recursive: true })
  try {
    await extractZipArchive(tmpZip, tmpExtract)
    const topEntries = fs.readdirSync(tmpExtract, { withFileTypes: true }).filter((e) => e.name !== '__MACOSX')
    let copySrc = tmpExtract
    if (topEntries.length === 1 && topEntries[0].isDirectory()) {
      copySrc = path.join(tmpExtract, topEntries[0].name)
    }
    fs.cpSync(copySrc, destDir, { recursive: true, force: true })
  } finally {
    try { fs.unlinkSync(tmpZip) } catch { /* ignore */ }
    try { fs.rmSync(tmpExtract, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

function collectSkillSyncDirs(slug: string, disabledNames: string[]): string[] {
  const seen = new Set<string>()
  const dirs: string[] = []
  for (const t of getActiveSkillTargets(slug, disabledNames)) {
    const resolved = path.resolve(t.dir)
    if (!seen.has(resolved)) {
      seen.add(resolved)
      dirs.push(t.dir)
    }
  }
  for (const t of getSkillTargets(slug)) {
    if (isValidSkillDir(t.dir)) {
      const resolved = path.resolve(t.dir)
      if (!seen.has(resolved)) {
        seen.add(resolved)
        dirs.push(t.dir)
      }
    }
  }
  return dirs
}

function locateExtractedSkillRoot(extractDir: string, slug: string): string {
  if (isValidSkillDir(extractDir)) return extractDir
  for (const sub of [
    path.join(extractDir, slug),
    path.join(extractDir, 'skills', slug),
    path.join(extractDir, '.claude', 'skills', slug),
    path.join(extractDir, '.agents', 'skills', slug)
  ]) {
    if (isValidSkillDir(sub)) return sub
  }
  const entries = fs.readdirSync(extractDir, { withFileTypes: true }).filter((e) => e.isDirectory())
  if (entries.length === 1) {
    const top = path.join(extractDir, entries[0].name)
    if (isValidSkillDir(top)) return top
    for (const sub of [
      path.join(top, slug),
      path.join(top, 'skills', slug),
      path.join(top, '.claude', 'skills', slug)
    ]) {
      if (isValidSkillDir(sub)) return sub
    }
    return top
  }
  return extractDir
}

function writeGithubSourceMeta(dir: string, repo: string, sha: string): void {
  const fp = path.join(dir, '.source.json')
  let prev: Record<string, unknown> = {}
  if (fs.existsSync(fp)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'))
      if (parsed && typeof parsed === 'object') prev = parsed as Record<string, unknown>
    } catch { /* ignore */ }
  }
  const next = {
    ...prev,
    sourceType: 'github',
    githubRepo: repo,
    repo,
    url: `https://github.com/${repo}`,
    sha,
    updatedAt: new Date().toISOString()
  }
  fs.writeFileSync(fp, JSON.stringify(next, null, 2), 'utf8')
}

async function applyGithubSkillUpdate(
  slug: string,
  githubRepo: string,
  remoteSha: string,
  disabledNames: string[] = []
): Promise<{ ok: boolean; syncedCount?: number; error?: string }> {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(slug)) return { ok: false, error: '非法 Skill 标识' }
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(githubRepo)) return { ok: false, error: '非法 GitHub 仓库格式' }

  const destDirs = collectSkillSyncDirs(slug, disabledNames)
  if (destDirs.length === 0) return { ok: false, error: '未找到可用的目标目录' }

  try {
    const gitDir = destDirs.find((d) => fs.existsSync(path.join(d, '.git')))
    if (gitDir) {
      const pullRes = await runShell(`git -C "${gitDir.replace(/"/g, '\\"')}" pull --ff-only`, 25_000)
      if (pullRes.code !== 0) {
        return { ok: false, error: `git pull 失败：${(pullRes.stderr || pullRes.stdout || '').trim().slice(0, 160)}` }
      }
      const newSha = (await getGitHeadSha(gitDir)) || remoteSha
      if (newSha) writeGithubSourceMeta(gitDir, githubRepo, newSha)

      for (const d of destDirs) {
        if (path.resolve(d) === path.resolve(gitDir)) continue
        copyDirDereferenced(gitDir, d, true)
      }
      return { ok: true, syncedCount: destDirs.length }
    }

    const tmpDir = path.join(os.tmpdir(), `awb-gh-${Date.now()}-${Math.random().toString(16).slice(2)}`)
    fs.mkdirSync(tmpDir, { recursive: true })
    try {
      const zipUrl = `https://api.github.com/repos/${githubRepo}/zipball/HEAD`
      await downloadAndExtractZip(zipUrl, tmpDir, { Accept: 'application/vnd.github+json' })
      const srcRoot = locateExtractedSkillRoot(tmpDir, slug)
      const latestSha = remoteSha || (await checkGithubRemoteHead(githubRepo))?.sha || ''
      if (latestSha) writeGithubSourceMeta(srcRoot, githubRepo, latestSha)

      for (const d of destDirs) {
        copyDirDereferenced(srcRoot, d)
      }
      return { ok: true, syncedCount: destDirs.length }
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

async function removeSkillAll(slug: string): Promise<{ ok: boolean; error?: string }> {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(slug)) return { ok: false, error: '非法 Skill 标识' }
  try {
    for (const t of getSkillTargets(slug)) {
      if (fs.existsSync(t.dir)) {
        fs.rmSync(t.dir, { recursive: true, force: true })
      }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function parseGithubImportUrl(rawUrl: string): { owner: string; repo: string; subpath: string } | null {
  const s = String(rawUrl || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '')
  // 支持简写 owner/repo
  const shortM = /^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/.exec(s)
  if (shortM) {
    return { owner: shortM[1], repo: shortM[2].replace(/\.git$/i, ''), subpath: '' }
  }
  const m = /^https?:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?(?:\/tree\/[^/]+(?:\/(.+))?)?$/i.exec(s)
  if (!m) return null
  const owner = m[1]
  const repo = m[2].replace(/\.git$/i, '')
  const subpath = (m[3] || '').replace(/^\/+|\/+$/g, '')
  if (!owner || !repo) return null
  if (subpath && subpath.split('/').some((seg) => !seg || seg === '.' || seg === '..')) return null
  return { owner, repo, subpath }
}

function findSkillDirsRecursive(rootDir: string, maxCount = 20): string[] {
  const found: string[] = []
  const skipNames = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'dist', 'build', '__MACOSX'])
  function walk(dir: string): void {
    if (found.length >= maxCount) return
    if (isValidSkillDir(dir)) {
      found.push(dir)
      return
    }
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      if (found.length >= maxCount) break
      if (!ent.isDirectory()) continue
      if (skipNames.has(ent.name)) continue
      walk(path.join(dir, ent.name))
    }
  }
  walk(rootDir)
  return found
}

function deriveImportedSlug(skillDir: string, fallbackName: string): string {
  const sanitize = (raw: string): string => {
    const cleaned = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^[-._]+|[-._]+$/g, '')
      .slice(0, 64)
    return /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(cleaned) ? cleaned : ''
  }
  const mdPath = fs.existsSync(path.join(skillDir, 'SKILL.md'))
    ? path.join(skillDir, 'SKILL.md')
    : path.join(skillDir, 'skill.md')
  if (fs.existsSync(mdPath)) {
    try {
      const text = fs.readFileSync(mdPath, 'utf8').slice(0, 2000)
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
      if (fm) {
        const mName = parseFrontmatterField(fm[1], 'name')
        const fromFm = sanitize(mName)
        if (fromFm) return fromFm
      }
    } catch { /* ignore */ }
  }
  return sanitize(path.basename(skillDir)) || sanitize(fallbackName) || `skill-${Date.now()}`
}

async function importSkillFromUrl(
  rawUrl: string,
  disabledNames: string[] = []
): Promise<{ ok: boolean; imported?: string[]; error?: string }> {
  const activeRoots = getSkillTargetRoots().filter((r) => !disabledNames.includes(r.name))
  if (activeRoots.length === 0) return { ok: false, error: '请至少启用一个同步目标 Agent' }

  const parsed = parseGithubImportUrl(rawUrl)
  if (!parsed) {
    // 支持直接粘贴 .zip 链接或含 .zip URL 的命令文本
    const zm = String(rawUrl || '').match(/https?:\/\/[^\s"'`;|)]+\.zip(?:\?[^\s"'`;|)]*)?/i)
    if (!zm) return { ok: false, error: '请粘贴 GitHub 仓库链接（或 owner/repo）或 .zip 链接' }
    const directZipUrl = zm[0]
    const fallbackSlug =
      path.basename(directZipUrl.split('?')[0], '.zip').replace(/[^a-z0-9._-]/gi, '-').toLowerCase() || 'imported-skill'
    const tmpDir = path.join(os.tmpdir(), `awb-zip-import-${Date.now()}-${Math.random().toString(16).slice(2)}`)
    fs.mkdirSync(tmpDir, { recursive: true })
    try {
      await downloadAndExtractZip(directZipUrl, tmpDir)
      const skillDirs = findSkillDirsRecursive(tmpDir, 20)
      const dirsToInstall = skillDirs.length > 0 ? skillDirs : [tmpDir]
      const imported: string[] = []
      for (const sDir of dirsToInstall) {
        const slug = deriveImportedSlug(sDir, fallbackSlug)
        for (const root of activeRoots) {
          copyDirDereferenced(sDir, path.join(root.skillsDir, slug))
        }
        imported.push(slug)
      }
      return { ok: true, imported }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }

  const githubRepo = `${parsed.owner}/${parsed.repo}`
  const headInfo = await checkGithubRemoteHead(githubRepo)
  const sha = headInfo?.sha || ''
  const zipUrl = `https://api.github.com/repos/${githubRepo}/zipball/HEAD`

  const tmpDir = path.join(os.tmpdir(), `awb-gh-import-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  fs.mkdirSync(tmpDir, { recursive: true })
  try {
    await downloadAndExtractZip(zipUrl, tmpDir, { Accept: 'application/vnd.github+json' })
    const searchRoot = parsed.subpath ? path.join(tmpDir, ...parsed.subpath.split('/')) : tmpDir
    if (!fs.existsSync(searchRoot) || !fs.statSync(searchRoot).isDirectory()) {
      return { ok: false, error: '仓库中未找到指定子目录' }
    }

    const skillDirs = findSkillDirsRecursive(searchRoot, 20)
    if (skillDirs.length === 0) {
      return { ok: false, error: '未在仓库中找到包含 SKILL.md 的目录' }
    }

    const imported: string[] = []
    const usedSlugs = new Set<string>()
    for (const sdir of skillDirs) {
      const fallback = path.resolve(sdir) === path.resolve(tmpDir) ? parsed.repo : path.basename(sdir)
      let slug = deriveImportedSlug(sdir, fallback)
      if (usedSlugs.has(slug)) {
        let idx = 2
        while (usedSlugs.has(`${slug}-${idx}`)) idx++
        slug = `${slug}-${idx}`
      }
      usedSlugs.add(slug)

      writeGithubSourceMeta(sdir, githubRepo, sha)
      for (const t of getActiveSkillTargets(slug, disabledNames)) {
        copyDirDereferenced(sdir, t.dir)
      }
      imported.push(slug)
    }

    return { ok: true, imported }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

async function importSkillFromFile(
  fileName: string,
  text: string | undefined,
  contentBase64: string | undefined,
  disabledNames: string[]
): Promise<{ ok: boolean; imported?: string[]; error?: string }> {
  const activeRoots = getSkillTargetRoots().filter((r) => !disabledNames.includes(r.name))
  if (activeRoots.length === 0) return { ok: false, error: '请至少启用一个同步目标 Agent' }
  const lower = String(fileName || '').toLowerCase()

  if (lower.endsWith('.md')) {
    const md = String(text || '')
    if (!md.trim()) return { ok: false, error: '文件内容为空' }
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)
    const fmName = fm ? parseFrontmatterField(fm[1], 'name') : ''
    const sanitize = (s: string) =>
      s
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^[-._]+|[-._]+$/g, '')
        .slice(0, 64)
    const fallback = sanitize(path.basename(fileName, path.extname(fileName)))
    const slug = sanitize(fmName) || (fallback && fallback !== 'skill' ? fallback : `skill-${Date.now().toString(36)}`)
    for (const root of activeRoots) {
      const dst = path.join(root.skillsDir, slug)
      fs.mkdirSync(dst, { recursive: true })
      fs.writeFileSync(path.join(dst, 'SKILL.md'), md, 'utf8')
    }
    return { ok: true, imported: [slug] }
  }

  if (lower.endsWith('.zip') && contentBase64) {
    const tmpDir = path.join(os.tmpdir(), `awb-drop-zip-${Date.now()}-${Math.random().toString(16).slice(2)}`)
    const zipPath = path.join(tmpDir, 'upload.zip')
    const outDir = path.join(tmpDir, 'out')
    fs.mkdirSync(outDir, { recursive: true })
    try {
      const buf = Buffer.from(contentBase64, 'base64')
      if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
        return { ok: false, error: '不是有效的 ZIP 文件' }
      }
      fs.writeFileSync(zipPath, buf)
      await extractZipArchive(zipPath, outDir)
      const skillDirs = findSkillDirsRecursive(outDir, 20)
      const dirs = skillDirs.length > 0 ? skillDirs : [outDir]
      const fallback = path.basename(fileName, '.zip').replace(/[^a-z0-9._-]/gi, '-').toLowerCase() || 'imported-skill'
      const imported: string[] = []
      for (const sDir of dirs) {
        const slug = deriveImportedSlug(sDir, fallback)
        for (const root of activeRoots) {
          copyDirDereferenced(sDir, path.join(root.skillsDir, slug))
        }
        imported.push(slug)
      }
      return { ok: true, imported }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }

  return { ok: false, error: '仅支持拖入 SKILL.md (.md) 或 .zip 文件' }
}

/* ==================== 插件入口激活 ==================== */

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('routing.get', async () => toPlainJson(await loadConfig(orca)))
  orca.panels.handle('env.detect', async () => toPlainJson(await detectHostEnv(true)))
  orca.panels.handle('kickoff.listSkills', async () => toPlainJson(listLocalSkillPreviews()))

  orca.panels.handle('routing.save', async ({ roles, presetId, deepBrief, kickoffModes }) => {
    let prevRaw: RoutingConfig | null = null
    try {
      const got = await orca.storage.get(STORAGE_KEY)
      if (got && typeof got === 'object' && !Array.isArray(got)) prevRaw = got as RoutingConfig
    } catch { /* ignore */ }

    const incoming = Array.isArray(kickoffModes) ? kickoffModes : []
    if (prevRaw && Array.isArray(prevRaw.kickoffModes)) {
      const prevList = prevRaw.kickoffModes
      const prevOn = prevList.filter((m) => m && m.enabled).length
      const nextOn = incoming.filter((m) => m && m.enabled).length
      if (incoming.length >= prevList.length && prevOn > 0 && nextOn === 0) {
        orca.panels.post('routing.changed', prevRaw)
        return toPlainJson(prevRaw)
      }
    }

    const normalizedModes = normalizeKickoffModes(kickoffModes, deepBrief)
    const next: RoutingConfig = {
      roles: normalizeRoles(roles),
      presetId: presetId || 'custom',
      deepBrief: normalizedModes.some((m) => m.id === DEFAULT_DEEP_ASK_ID && m.enabled),
      kickoffModes: normalizedModes,
      updatedAt: new Date().toISOString()
    }
    await orca.storage.set(STORAGE_KEY, next)
    orca.panels.post('routing.changed', next)
    return toPlainJson(next)
  })

  orca.panels.handle('routing.reset', async () => {
    const next = await makeAdaptiveDefault()
    await orca.storage.set(STORAGE_KEY, next)
    orca.panels.post('routing.changed', next)
    return toPlainJson(next)
  })

  orca.panels.handle('skills.scan', async () => toPlainJson(await scanAllSkillsAndUpdates(orca)))

  orca.panels.handle('skills.applyUpdate', async ({ slug, githubRepo, remoteSha }) => {
    const disabled = await getDisabledTargets(orca)
    return toPlainJson(await applyGithubSkillUpdate(slug, githubRepo, remoteSha || '', disabled))
  })

  orca.panels.handle('skills.syncOne', async ({ slug }) => {
    const disabled = await getDisabledTargets(orca)
    return toPlainJson(syncLocalSkillToAll(slug, disabled))
  })

  orca.panels.handle('skills.syncAllMissing', async () => {
    const disabled = await getDisabledTargets(orca)
    return toPlainJson(syncAllMissingSkills(disabled))
  })

  orca.panels.handle('skills.toggleTarget', async ({ name }) => {
    const cur = await getDisabledTargets(orca)
    const next = cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name]
    await orca.storage.set(DISABLED_TARGETS_KEY, next)
    return { ok: true, disabledTargets: next }
  })

  orca.panels.handle('skills.pruneDisabled', async () => {
    const disabled = await getDisabledTargets(orca)
    return toPlainJson(pruneDisabledTargetDirs(disabled))
  })

  orca.panels.handle('skills.remove', async ({ slug }) => toPlainJson(await removeSkillAll(slug)))

  orca.panels.handle('skills.importUrl', async ({ url }) => {
    const disabled = await getDisabledTargets(orca)
    return toPlainJson(await importSkillFromUrl(url, disabled))
  })

  orca.panels.handle('skills.importFile', async ({ fileName, text, contentBase64 }) => {
    const disabled = await getDisabledTargets(orca)
    return toPlainJson(await importSkillFromFile(fileName, text, contentBase64, disabled))
  })

  orca.panels.handle('rules.load', async () => {
    try {
      const saved = await orca.storage.get(RULES_STORAGE_KEY)
      return { ok: true, rules: Array.isArray(saved) ? (saved as RuleItem[]) : [] }
    } catch (err) {
      return { ok: false, rules: [], error: err instanceof Error ? err.message : String(err) }
    }
  })

  orca.panels.handle('rules.save', async ({ rules }) => {
    try {
      const arr = Array.isArray(rules) ? rules : []
      await orca.storage.set(RULES_STORAGE_KEY, arr)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  orca.panels.handle('clipboard.copy', async ({ text }) => writeSystemClipboard(String(text ?? '')))

  orca.panels.handle('shell.openUrl', async ({ url }) => {
    const u = String(url || '').trim()
    if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i.test(u)) return { ok: false }
    try {
      if (process.platform === 'win32') {
        spawn('cmd', ['/c', 'start', '', u], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
      } else if (process.platform === 'darwin') {
        spawn('open', [u], { detached: true, stdio: 'ignore' }).unref()
      } else {
        spawn('xdg-open', [u], { detached: true, stdio: 'ignore' }).unref()
      }
      return { ok: true }
    } catch {
      return { ok: false }
    }
  })
}
