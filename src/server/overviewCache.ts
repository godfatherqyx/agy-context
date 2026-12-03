import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  Category,
  DshSessionDetail,
  DshSummaryPreview,
  OverviewSessionCard,
  RingCategory,
  SessionDayLedger,
  SessionKind,
  SessionSnapshot,
} from '../shared/types.js'
import { getPluginDataDir } from './dshLinker.js'

const CACHE_VERSION = 2
const MAX_MEM_ENTRIES = 512

export interface SessionOverviewSummary {
  id: string
  kind: SessionKind
  title: string
  workspace: string
  model?: string
  provider?: string
  createdAt: number
  updatedAt: number
  status: 'running' | 'idle' | 'error'
  turns: number
  steps: number
  toolCalls: number
  dshCallCount: number
  costUsd: number | null
  contextUsed: number
  contextWindow: number
  categories: Record<Category, number>
  tokens: {
    uncachedInputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    outputTokens: number
    totalBilledTokens: number
    cacheHitRate: number
    byRing: Record<RingCategory, number>
  }
  timing: {
    wallMs: number
    modelMs: number
    toolsMs: number
    otherMs: number
  }
  dailyLedger: Record<string, SessionDayLedger>
  toolTally: Record<string, number>
  programTally: Record<string, number>
  skillTally: Record<string, number>
  topTools?: Array<{ name: string; count: number }>
  filePath?: string
}

export interface CachedOverviewEntry {
  sig: string
  updatedAt: number
  summary: SessionOverviewSummary
}

export interface OverviewCacheStore {
  pluginDataDir: string
  entries: Map<string, CachedOverviewEntry>
  dirty: boolean
}

const storesByDir = new Map<string, OverviewCacheStore>()

export function loadOverviewCache(pluginDataDir = getPluginDataDir()): OverviewCacheStore {
  const existing = storesByDir.get(pluginDataDir)
  if (existing) return existing

  const entries = new Map<string, CachedOverviewEntry>()
  const fp = join(pluginDataDir, 'overview-cache.v1.json')
  try {
    const raw = readFileSync(fp, 'utf8')
    const parsed = JSON.parse(raw) as {
      version?: number
      entries?: Record<string, CachedOverviewEntry>
    }
    if (parsed && parsed.version === CACHE_VERSION && parsed.entries && typeof parsed.entries === 'object') {
      for (const [k, v] of Object.entries(parsed.entries)) {
        if (v && typeof v.sig === 'string' && v.summary) {
          entries.set(k, v)
        }
      }
    }
  } catch {
    // cold start or corrupted cache file -> start fresh
  }

  const store: OverviewCacheStore = { pluginDataDir, entries, dirty: false }
  storesByDir.set(pluginDataDir, store)
  return store
}

export function getCachedSummary(
  store: OverviewCacheStore,
  key: string,
  sig: string,
): SessionOverviewSummary | null {
  const hit = store.entries.get(key)
  if (!hit || hit.sig !== sig) return null
  return hit.summary
}

export function setCachedSummary(
  store: OverviewCacheStore,
  key: string,
  sig: string,
  summary: SessionOverviewSummary,
): void {
  store.entries.delete(key)
  store.entries.set(key, { sig, updatedAt: summary.updatedAt, summary })
  store.dirty = true
  if (store.entries.size > MAX_MEM_ENTRIES) {
    const oldest = store.entries.keys().next().value
    if (oldest) store.entries.delete(oldest)
  }
}

export function pruneAndSaveOverviewCache(
  store: OverviewCacheStore,
  activeKeys?: Set<string>,
): void {
  if (activeKeys && activeKeys.size > 0) {
    for (const k of [...store.entries.keys()]) {
      if (!activeKeys.has(k) && store.entries.size > MAX_MEM_ENTRIES * 0.75) {
        store.entries.delete(k)
        store.dirty = true
      }
    }
  }
  if (!store.dirty) return
  try {
    mkdirSync(store.pluginDataDir, { recursive: true })
    const fp = join(store.pluginDataDir, 'overview-cache.v1.json')
    const tmp = `${fp}.${process.pid}.tmp`
    const payload = {
      version: CACHE_VERSION,
      entries: Object.fromEntries(store.entries.entries()),
    }
    writeFileSync(tmp, JSON.stringify(payload), 'utf8')
    renameSync(tmp, fp)
    store.dirty = false
  } catch {
    // non-fatal if plugin data dir is read-only
  }
}

export function snapshotToSummary(s: SessionSnapshot): SessionOverviewSummary {
  return {
    id: s.id,
    kind: 'antigravity',
    title: s.title,
    workspace: s.workspace || 'Antigravity',
    model: s.model,
    provider: s.provider,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    status: s.status,
    turns: s.turns,
    steps: s.steps,
    toolCalls: s.toolCalls,
    dshCallCount: s.dshCallCount,
    costUsd: s.costUsd,
    contextUsed: s.current.total,
    contextWindow: s.current.contextWindow,
    categories: {
      system: s.current.system,
      tools: s.current.tools,
      user: s.current.user,
      inject: s.current.inject,
      skill: s.current.skill,
      assistant: s.current.assistant,
      tool: s.current.tool,
    },
    tokens: {
      uncachedInputTokens: s.tokens.uncachedInputTokens,
      cacheReadTokens: s.tokens.cacheReadTokens,
      cacheWriteTokens: s.tokens.cacheWriteTokens,
      outputTokens: s.tokens.outputTokens,
      totalBilledTokens: s.tokens.totalBilledTokens,
      cacheHitRate: s.tokens.cacheHitRate,
      byRing: { ...s.tokens.byRing },
    },
    timing: {
      wallMs: s.timing.wallMs,
      modelMs: s.timing.modelMs,
      toolsMs: s.timing.toolsMs,
      otherMs: s.timing.otherMs,
    },
    dailyLedger: s.dailyLedger ?? {},
    toolTally: s.toolTally,
    programTally: s.programTally,
    skillTally: s.skillTally,
  }
}

export function dshDetailToSummary(d: DshSessionDetail): SessionOverviewSummary {
  const topTools = Object.entries(d.toolTally)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, count]) => ({ name, count }))

  return {
    id: d.id,
    kind: 'dsh',
    title: d.title || d.id,
    workspace: d.cwd || 'DSH',
    model: d.model,
    provider: d.provider,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    status: 'idle',
    turns: d.turns,
    steps: d.steps,
    toolCalls: d.toolCalls,
    dshCallCount: 0,
    costUsd: d.costUsd,
    contextUsed: d.current.total,
    contextWindow: d.contextWindow,
    categories: {
      system: d.current.system,
      tools: d.current.tools,
      user: d.current.user,
      inject: d.current.inject,
      skill: d.current.skill,
      assistant: d.current.assistant,
      tool: d.current.tool,
    },
    tokens: {
      uncachedInputTokens: d.tokens.uncachedInputTokens,
      cacheReadTokens: d.tokens.cacheReadTokens,
      cacheWriteTokens: d.tokens.cacheWriteTokens,
      outputTokens: d.tokens.outputTokens,
      totalBilledTokens: d.tokens.totalBilledTokens,
      cacheHitRate: d.tokens.cacheHitRate,
      byRing: { ...d.tokens.byRing },
    },
    timing: {
      wallMs: d.timing.wallMs,
      modelMs: d.timing.modelMs,
      toolsMs: d.timing.toolsMs,
      otherMs: d.timing.otherMs,
    },
    dailyLedger: d.dailyLedger ?? {},
    toolTally: d.toolTally,
    programTally: d.programTally,
    skillTally: {},
    topTools,
    filePath: d.filePath,
  }
}

export function summaryToOverviewCard(s: SessionOverviewSummary): OverviewSessionCard {
  return {
    id: s.id,
    kind: s.kind,
    title: s.title,
    workspace: s.workspace,
    model: s.model,
    provider: s.provider,
    updatedAt: s.updatedAt,
    createdAt: s.createdAt,
    turns: s.turns,
    steps: s.steps,
    billedTokens: s.tokens.totalBilledTokens,
    cacheHitRate: s.tokens.cacheHitRate,
    costUsd: s.costUsd,
    contextUsed: s.contextUsed,
    contextWindow: s.contextWindow,
    categories: s.categories,
    dshCallCount: s.dshCallCount,
    status: s.status,
  }
}

export function summaryToDshPreview(s: SessionOverviewSummary): DshSummaryPreview {
  return {
    sessionId: s.id,
    title: s.title,
    model: s.model,
    provider: s.provider,
    contextWindow: s.contextWindow,
    steps: s.steps,
    turns: s.turns,
    toolCalls: s.toolCalls,
    billedTokens: s.tokens.totalBilledTokens,
    cacheHitRate: s.tokens.cacheHitRate,
    costUsd: s.costUsd,
    currentTotal: s.contextUsed,
    topTools:
      s.topTools ??
      Object.entries(s.toolTally)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, count]) => ({ name, count })),
    filePath: s.filePath ?? '',
  }
}
