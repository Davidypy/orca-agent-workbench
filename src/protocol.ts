export interface RoleRoute {
  id: string
  label: string
  agent: string
  model: string
  effort: string
  enabled?: boolean
}

export interface KickoffMode {
  id: string
  kind: 'builtin' | 'skill' | 'custom'
  title: string
  hint: string
  enabled: boolean
  skillSlug?: string
  promptText?: string
}

export interface LocalSkillPreview {
  slug: string
  title: string
  summary: string
  previewLines: string[]
  rawSnippet: string
}

export interface RoutingConfig {
  roles: RoleRoute[]
  presetId?: string
  deepBrief?: boolean
  kickoffModes?: KickoffMode[]
  updatedAt: string
}

export interface DetectedAgent {
  id: string
  name: string
  isDefault: boolean
}

export interface DetectedModel {
  id: string
  label: string
  efforts?: string[]
}

export interface HostEnvInfo {
  agents: DetectedAgent[]
  modelsByAgent: Record<string, DetectedModel[]>
  detectedAt: string
}

export interface SkillUpdateItem {
  slug: string
  title: string
  localVersion: string
  remoteVersion: string
  zipUrl: string
  hasUpdate: boolean
  sourceType: 'github' | 'local'
  githubRepo?: string
  isGitRepo?: boolean
  remoteSha?: string
}

export interface ManagedSkillItem {
  slug: string
  title: string
  desc: string
  sourceType: 'github' | 'local'
  githubRepo?: string
  isGitRepo?: boolean
  localSha?: string
  remoteSha?: string
  originTag: 'orca-builtin' | 'codex-builtin' | 'antigravity-builtin' | 'app-builtin' | 'user'
  protected: boolean
  daysAgo: number
  localVersion: string
  remoteVersion: string
  zipUrl: string
  covMask: number
  status: 'update_available' | 'missing_targets' | 'synced'
}

export interface SkillsScanResult {
  ok: boolean
  localVersion: string
  skillUpdates: SkillUpdateItem[]
  skillsCatalog: ManagedSkillItem[]
  syncedAgentNames: string[]
  allDetectedNames: string[]
  disabledTargets: string[]
  newAgentsDetected: string[]
  totalMissingCount: number
  checkedAt: string
  error?: string
}

export interface RuleItem {
  id: string
  name: string
  scope: 'global' | 'project'
  folder: string
  content: string
  enabled: boolean
  updatedAt: number
}

declare module 'orca' {
  interface PluginRequests {
    'routing.get': { output: RoutingConfig }
    'routing.save': {
      input: {
        roles: RoleRoute[]
        presetId?: string
        deepBrief?: boolean
        kickoffModes?: KickoffMode[]
      }
      output: RoutingConfig
    }
    'routing.reset': { output: RoutingConfig }
    'kickoff.listSkills': { output: LocalSkillPreview[] }
    'env.detect': { output: HostEnvInfo }
    'skills.scan': { output: SkillsScanResult }
    'skills.applyUpdate': {
      input: {
        slug: string
        githubRepo: string
        remoteSha?: string
      }
      output: { ok: boolean; syncedCount?: number; error?: string }
    }
    'skills.syncOne': { input: { slug: string }; output: { ok: boolean; syncedCount?: number; error?: string } }
    'skills.syncAllMissing': {
      output: {
        ok: boolean
        totalMissing: number
        fixedSkills: number
        failedSkills: number
        errors: { slug: string; error: string }[]
        error?: string
      }
    }
    'skills.toggleTarget': { input: { name: string }; output: { ok: boolean; disabledTargets: string[] } }
    'skills.pruneDisabled': { output: { ok: boolean; removedCount: number; error?: string } }
    'skills.remove': { input: { slug: string }; output: { ok: boolean; error?: string } }
    'skills.importUrl': { input: { url: string }; output: { ok: boolean; imported?: string[]; error?: string } }
    'skills.importFile': {
      input: { fileName: string; text?: string; contentBase64?: string }
      output: { ok: boolean; imported?: string[]; error?: string }
    }
    'rules.load': { output: { ok: boolean; rules: RuleItem[]; error?: string } }
    'rules.save': { input: { rules: RuleItem[] }; output: { ok: boolean; error?: string } }
    'clipboard.copy': { input: { text: string }; output: { ok: boolean; error?: string } }
    'shell.openUrl': { input: { url: string }; output: { ok: boolean } }
  }
  interface PluginPanelEvents {
    'routing.changed': RoutingConfig
  }
}
