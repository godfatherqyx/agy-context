import { dayKeyOf, emptyRingMap } from '../shared/categories.js'
import type {
  OverviewDayBucket,
  OverviewResponse,
  OverviewSessionCard,
  OverviewTallyItem,
  SessionDayLedger,
  SessionSnapshot,
} from '../shared/types.js'
import { agySnapshotToOverviewCard, getAgyRootDir, parseAgyTranscript, scanAgySessions } from './agyParser.js'
import { readLiveIndex } from './dshLinker.js'
import { dshDetailToOverviewCard, getDshHome, parseDshSession, scanDshSessions } from './dshParser.js'

function minDayKeyForRange(range: OverviewResponse['range'], nowMs: number): string | null {
  if (range === 'all') return null
  if (range === 'today') return dayKeyOf(nowMs)
  const daysBack = range === '7d' ? 6 : 29
  return dayKeyOf(nowMs - daysBack * 86_400_000)
}

function addTally(
  map: Map<string, { count: number; lastTime: number; sessions: Set<string> }>,
  name: string,
  count: number,
  time: number,
  sessionId: string,
): void {
  if (!name) return
  let entry = map.get(name)
  if (!entry) {
    entry = { count: 0, lastTime: time, sessions: new Set() }
    map.set(name, entry)
  }
  entry.count += count
  if (time > entry.lastTime) entry.lastTime = time
  entry.sessions.add(sessionId)
}

function tallyMapToArray(
  map: Map<string, { count: number; lastTime: number; sessions: Set<string> }>,
  limit = 20,
): OverviewTallyItem[] {
  return [...map.entries()]
    .map(([name, v]) => ({
      name,
      count: v.count,
      lastTime: v.lastTime,
      sessions: v.sessions.size,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
}

function fallbackDayEntry(
  updatedAt: number,
  tokens: SessionSnapshot['tokens'],
  costUsd: number | null,
  requests: number,
  steps: number,
  turns: number,
  toolCalls: number,
  dshCalls: number,
  timing: SessionSnapshot['timing'],
  toolTally: Record<string, number>,
  programTally: Record<string, number>,
  skillTally: Record<string, number>,
): SessionDayLedger {
  return {
    day: dayKeyOf(updatedAt),
    uncachedInputTokens: tokens.uncachedInputTokens,
    cacheReadTokens: tokens.cacheReadTokens,
    cacheWriteTokens: tokens.cacheWriteTokens,
    outputTokens: tokens.outputTokens,
    billedTokens: tokens.totalBilledTokens,
    costUsd: costUsd ?? 0,
    requests,
    steps,
    turns,
    toolCalls,
    dshCalls,
    wallMs: timing.wallMs,
    modelMs: timing.modelMs,
    toolsMs: timing.toolsMs,
    otherMs: timing.otherMs,
    byRing: { ...tokens.byRing },
    toolTally,
    programTally,
    skillTally,
    lastTime: updatedAt,
  }
}

export function buildOverview(opts?: {
  range?: OverviewResponse['range']
  sourceFilter?: OverviewResponse['sourceFilter']
  day?: string
  agyRoot?: string
  dshHome?: string
}): OverviewResponse {
  const now = Date.now()
  const range = opts?.range ?? '30d'
  const sourceFilter = opts?.sourceFilter ?? 'all'
  const minDayKey = minDayKeyForRange(range, now)
  const isDayInScope = (day: string): boolean => {
    if (opts?.day) return day === opts.day
    return !minDayKey || day >= minDayKey
  }

  const agyRoot = opts?.agyRoot ?? getAgyRootDir()
  const dshHome = opts?.dshHome ?? getDshHome()
  const liveIndex = readLiveIndex()

  const agyEntries = scanAgySessions(agyRoot)
  const dshEntries = scanDshSessions(dshHome)

  const agySnapshots: SessionSnapshot[] = []
  for (const e of agyEntries.slice(0, 80)) {
    const snap = parseAgyTranscript(e, { liveIndex, dshHome })
    if (snap) agySnapshots.push(snap)
  }

  const dshDetails = []
  for (const e of dshEntries.slice(0, 120)) {
    const d = parseDshSession(e.filePath)
    if (d) dshDetails.push(d)
  }

  const dayBuckets = new Map<string, { tokens: number; costUsd: number; sessions: Set<string>; requests: number }>()
  const ensureDay = (k: string) => {
    let b = dayBuckets.get(k)
    if (!b) {
      b = { tokens: 0, costUsd: 0, sessions: new Set(), requests: 0 }
      dayBuckets.set(k, b)
    }
    return b
  }

  const allCards: OverviewSessionCard[] = []
  const tokenByRing = emptyRingMap()
  const skillMap = new Map<string, { count: number; lastTime: number; sessions: Set<string> }>()
  const toolMap = new Map<string, { count: number; lastTime: number; sessions: Set<string> }>()
  const cmdMap = new Map<string, { count: number; lastTime: number; sessions: Set<string> }>()
  const wsMap = new Map<string, { count: number; lastTime: number; sessions: Set<string> }>()

  let totalBilled = 0
  let totalCacheRead = 0
  let totalInput = 0
  let totalCostUsd = 0
  let totalTurns = 0
  let totalToolCalls = 0
  let totalWallMs = 0
  let totalModelMs = 0
  let totalToolsMs = 0
  let totalOtherMs = 0
  let totalDshMcpRuns = 0
  let agyCount = 0
  let dshCount = 0

  const foldSession = (
    id: string,
    kind: 'antigravity' | 'dsh',
    workspace: string,
    lifetimeBilled: number,
    lifetimeCostUsd: number | null,
    baseCard: OverviewSessionCard,
    entries: SessionDayLedger[],
  ) => {
    for (const dl of entries) {
      const db = ensureDay(dl.day)
      db.tokens += dl.billedTokens
      db.costUsd += dl.costUsd
      db.sessions.add(id)
      db.requests += dl.requests
    }

    const scoped = entries.filter(dl => isDayInScope(dl.day))
    if (scoped.length === 0) return

    let sBilled = 0
    let sCacheRead = 0
    let sInput = 0
    let sCostUsd = 0
    let sTurns = 0
    let sSteps = 0
    let sToolCalls = 0
    let sDshCalls = 0
    let sWallMs = 0
    let sModelMs = 0
    let sToolsMs = 0
    let sOtherMs = 0
    let sLastTime = 0

    for (const dl of scoped) {
      sBilled += dl.billedTokens
      sCacheRead += dl.cacheReadTokens
      sInput += dl.uncachedInputTokens + dl.cacheReadTokens + dl.cacheWriteTokens
      sCostUsd += dl.costUsd
      sTurns += dl.turns
      sSteps += dl.steps
      sToolCalls += dl.toolCalls
      sDshCalls += dl.dshCalls
      sWallMs += dl.wallMs
      sModelMs += dl.modelMs
      sToolsMs += dl.toolsMs
      sOtherMs += dl.otherMs
      if (dl.lastTime > sLastTime) sLastTime = dl.lastTime

      for (const rk of Object.keys(tokenByRing) as (keyof typeof tokenByRing)[]) {
        tokenByRing[rk] += dl.byRing[rk] ?? 0
      }
      for (const [k, v] of Object.entries(dl.skillTally)) addTally(skillMap, k, v, dl.lastTime, id)
      for (const [k, v] of Object.entries(dl.toolTally)) addTally(toolMap, k, v, dl.lastTime, id)
      for (const [k, v] of Object.entries(dl.programTally)) addTally(cmdMap, k, v, dl.lastTime, id)
    }

    if (kind === 'antigravity') agyCount++
    else dshCount++

    totalBilled += sBilled
    totalCacheRead += sCacheRead
    totalInput += sInput
    totalCostUsd += sCostUsd
    totalTurns += sTurns
    totalToolCalls += sToolCalls
    totalWallMs += sWallMs
    totalModelMs += sModelMs
    totalToolsMs += sToolsMs
    totalOtherMs += sOtherMs
    totalDshMcpRuns += sDshCalls
    addTally(wsMap, workspace, 1, sLastTime || baseCard.updatedAt, id)

    allCards.push({
      ...baseCard,
      updatedAt: sLastTime || baseCard.updatedAt,
      turns: sTurns || 1,
      steps: sSteps,
      billedTokens: sBilled,
      cacheHitRate: sInput > 0 ? sCacheRead / sInput : 0,
      costUsd: sBilled > 0 ? sCostUsd : null,
      dshCallCount: sDshCalls,
      lifetimeBilledTokens: lifetimeBilled,
      lifetimeCostUsd,
    })
  }

  if (sourceFilter !== 'dsh') {
    for (const s of agySnapshots) {
      const ledgerValues = Object.values(s.dailyLedger ?? {})
      const entries =
        ledgerValues.length > 0
          ? ledgerValues
          : [
              fallbackDayEntry(
                s.updatedAt,
                s.tokens,
                s.costUsd,
                s.requests.length,
                s.steps,
                s.turns,
                s.toolCalls,
                s.dshCallCount,
                s.timing,
                s.toolTally,
                s.programTally,
                s.skillTally,
              ),
            ]
      foldSession(
        s.id,
        'antigravity',
        s.workspace || 'Antigravity',
        s.tokens.totalBilledTokens,
        s.costUsd,
        agySnapshotToOverviewCard(s),
        entries,
      )
    }
  }

  if (sourceFilter !== 'antigravity') {
    for (const d of dshDetails) {
      const ledgerValues = Object.values(d.dailyLedger ?? {})
      const entries =
        ledgerValues.length > 0
          ? ledgerValues
          : [
              fallbackDayEntry(
                d.updatedAt,
                d.tokens,
                d.costUsd,
                d.requests.length,
                d.steps,
                d.turns,
                d.toolCalls,
                0,
                d.timing,
                d.toolTally,
                d.programTally,
                {},
              ),
            ]
      foldSession(
        d.id,
        'dsh',
        d.cwd || 'DSH',
        d.tokens.totalBilledTokens,
        d.costUsd,
        dshDetailToOverviewCard(d),
        entries,
      )
    }
  }

  allCards.sort((a, b) => b.updatedAt - a.updatedAt)

  const buildDays = (n: number): OverviewDayBucket[] => {
    const out: OverviewDayBucket[] = []
    for (let i = n - 1; i >= 0; i--) {
      const k = dayKeyOf(now - i * 86_400_000)
      const b = dayBuckets.get(k)
      out.push({
        day: k,
        tokens: b?.tokens ?? 0,
        costUsd: b?.costUsd ?? 0,
        sessions: b?.sessions.size ?? 0,
        requests: b?.requests ?? 0,
      })
    }
    return out
  }

  return {
    generatedAt: now,
    range,
    sourceFilter,
    kpis: {
      sessionCount: allCards.length,
      antigravityCount: agyCount,
      dshCount,
      billedTokens: totalBilled,
      costUsd: totalCostUsd,
      cacheHitRate: totalInput > 0 ? totalCacheRead / totalInput : 0,
      turns: totalTurns,
      toolCalls: totalToolCalls,
      wallMs: totalWallMs,
      dshMcpRuns: totalDshMcpRuns,
    },
    tokenByRing,
    timing: {
      wallMs: totalWallMs,
      modelMs: totalModelMs,
      toolsMs: totalToolsMs,
      otherMs: totalOtherMs,
    },
    daily7d: buildDays(7),
    heatmap56d: buildDays(56),
    skills: tallyMapToArray(skillMap, 15),
    tools: tallyMapToArray(toolMap, 15),
    commands: tallyMapToArray(cmdMap, 15),
    workspaces: tallyMapToArray(wsMap, 15),
    sessions: allCards,
  }
}
