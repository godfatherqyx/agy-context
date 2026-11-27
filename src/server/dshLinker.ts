import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  dshSummaryOf,
  encodeDshWorkspaceDir,
  findDshSessionFile,
  getDshHome,
  parseDshSession,
  scanDshSessions,
} from './dshParser.js'
import type { DshMcpCallRecord, DshSessionDetail } from '../shared/types.js'

export interface LiveDshCallState {
  toolCallId: string
  conversationId: string
  toolName: 'dsh_run' | 'dsh_task_start' | 'dsh_task_status' | 'dsh_task_result'
  task?: string
  cwd?: string
  model?: string
  provider?: string
  permissionMode?: string
  reasoningEffort?: string
  sessionId?: string
  jobId?: string
  startedAt: number
  endedAt?: number
  status: 'running' | 'finished' | 'failed'
  error?: string
}

export interface LiveConversationState {
  conversationId: string
  workspacePaths?: string[]
  transcriptPath?: string
  modelName?: string
  cwd?: string
  lastUserInput?: string
  updatedAt: number
}

export interface LiveIndexFile {
  conversations: Record<string, LiveConversationState>
  dshCalls: Record<string, LiveDshCallState>
}

export function getPluginDataDir(): string {
  const dir = process.env.PLUGIN_DATA?.trim()
  if (dir) return dir
  return join(process.env.HOME || '~', '.gemini', 'config', 'plugin-data', 'agy-context')
}

export function readLiveIndex(pluginDataDir = getPluginDataDir()): LiveIndexFile {
  const fp = join(pluginDataDir, 'live-index.json')
  try {
    const raw = readFileSync(fp, 'utf8')
    const parsed = JSON.parse(raw) as Partial<LiveIndexFile>
    return {
      conversations: parsed.conversations && typeof parsed.conversations === 'object' ? parsed.conversations : {},
      dshCalls: parsed.dshCalls && typeof parsed.dshCalls === 'object' ? parsed.dshCalls : {},
    }
  } catch {
    return { conversations: {}, dshCalls: {} }
  }
}

export function normalizeDshToolName(
  toolName: string,
  unwrappedArgs: Record<string, unknown>,
): DshMcpCallRecord['toolName'] | null {
  if (toolName === 'call_mcp_tool') {
    const srv = String(unwrappedArgs.ServerName ?? unwrappedArgs.serverName ?? '')
    const fn = String(unwrappedArgs.ToolName ?? unwrappedArgs.toolName ?? '')
    if (srv !== 'deepseek-harness') return null
    if (fn === 'dsh_run' || fn === 'dsh_task_start' || fn === 'dsh_task_status' || fn === 'dsh_task_result') {
      return fn
    }
    return null
  }
  const m = toolName.match(/^(?:mcp_)?deepseek-harness_(dsh_run|dsh_task_start|dsh_task_status|dsh_task_result)$/)
  if (m) return m[1] as DshMcpCallRecord['toolName']
  return null
}

export function parseDshMcpResultBody(rawContent: string): Record<string, unknown> | null {
  if (!rawContent) return null
  // Strip leading Created At / Completed At header lines emitted by Antigravity
  const cleaned = rawContent
    .split('\n')
    .filter(line => !/^(?:Created At|Completed At):\s+/i.test(line))
    .join('\n')
    .trim()

  if (!cleaned) return null
  const firstBrace = cleaned.indexOf('{')
  const lastBrace = cleaned.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) return null
  try {
    const obj = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
    return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function heuristicFindLiveDshSession(
  cwd: string | undefined,
  startedAt: number,
  dshHome = getDshHome(),
): string | undefined {
  const all = scanDshSessions(dshHome)
  const encodedHint = cwd ? encodeDshWorkspaceDir(cwd) : null
  const windowStart = startedAt - 15_000
  const candidates = all.filter(entry => {
    if (entry.mtimeMs < windowStart) return false
    if (encodedHint && !entry.encodedWorkspace.includes(cwd!.split('/').pop() || '')) return false
    return true
  })
  return candidates[0]?.sessionId
}

export function enrichDshCalls(
  rawCalls: DshMcpCallRecord[],
  conversationId: string,
  liveIndex: LiveIndexFile,
  dshHome = getDshHome(),
): DshMcpCallRecord[] {
  // Merge live in-flight hook records for this conversation
  const merged = new Map<string, DshMcpCallRecord>()

  for (const c of rawCalls) {
    const key = c.jobId ? `job:${c.jobId}` : `step:${c.step}:${c.toolName}`
    const prev = merged.get(key)
    if (!prev) {
      merged.set(key, { ...c })
    } else {
      merged.set(key, {
        ...prev,
        state: c.state !== 'unknown' ? c.state : prev.state,
        sessionId: c.sessionId || prev.sessionId,
        endedAt: c.endedAt ?? prev.endedAt,
        elapsedSeconds: c.elapsedSeconds ?? prev.elapsedSeconds,
        answer: c.answer ?? prev.answer,
        answerPreview: c.answerPreview ?? prev.answerPreview,
        errors: c.errors && c.errors.length > 0 ? c.errors : prev.errors,
        pollCount: prev.pollCount + 1,
      })
    }
  }

  for (const live of Object.values(liveIndex.dshCalls)) {
    if (live.conversationId !== conversationId) continue
    if (live.status !== 'running') continue
    const alreadyPresent = [...merged.values()].some(
      m => (live.jobId && m.jobId === live.jobId) || Math.abs(m.startedAt - live.startedAt) < 4000,
    )
    if (!alreadyPresent) {
      const guessedSession = live.sessionId || heuristicFindLiveDshSession(live.cwd, live.startedAt, dshHome)
      merged.set(`live:${live.toolCallId}`, {
        id: `dsh-live-${live.toolCallId}`,
        toolCallId: live.toolCallId,
        step: 999999,
        turn: 0,
        toolName: live.toolName,
        jobId: live.jobId,
        sessionId: guessedSession,
        task: live.task ?? '(running DSH task)',
        cwd: live.cwd,
        requestedModel: live.model,
        requestedProvider: live.provider,
        permissionMode: live.permissionMode,
        reasoningEffort: live.reasoningEffort,
        state: 'running',
        startedAt: live.startedAt,
        pollCount: 1,
      })
    }
  }

  const out = [...merged.values()].sort((a, b) => a.startedAt - b.startedAt)
  for (const rec of out) {
    if (!rec.sessionId && rec.state === 'running') {
      rec.sessionId = heuristicFindLiveDshSession(rec.cwd, rec.startedAt, dshHome)
    }
    if (rec.sessionId) {
      const file = findDshSessionFile(rec.sessionId, rec.cwd, dshHome)
      if (file) {
        const detail: DshSessionDetail | null = parseDshSession(file.filePath)
        if (detail) {
          rec.dshSummary = dshSummaryOf(detail)
        }
      }
    }
  }

  return out
}
