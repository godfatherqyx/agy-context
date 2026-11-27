import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  getPluginDataDir,
  normalizeDshToolName,
  parseDshMcpResultBody,
  readLiveIndex,
  type LiveIndexFile,
} from '../server/dshLinker.js'

function writeLiveIndexAtomic(pluginDataDir: string, data: LiveIndexFile): void {
  mkdirSync(pluginDataDir, { recursive: true })
  const target = join(pluginDataDir, 'live-index.json')
  const tmp = `${target}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(data), 'utf8')
  renameSync(tmp, target)
}

function pruneIndex(idx: LiveIndexFile): void {
  const convEntries = Object.entries(idx.conversations).sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  if (convEntries.length > 50) {
    idx.conversations = Object.fromEntries(convEntries.slice(0, 50))
  }
  const dshEntries = Object.entries(idx.dshCalls).sort((a, b) => b[1].startedAt - a[1].startedAt)
  if (dshEntries.length > 100) {
    idx.dshCalls = Object.fromEntries(dshEntries.slice(0, 100))
  }
}

function unwrapArg(val: unknown): unknown {
  if (typeof val !== 'string') return val
  const trimmed = val.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}'))
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return val
    }
  }
  return val
}

function unwrapRecord(raw: unknown): Record<string, unknown> {
  const u = unwrapArg(raw)
  if (!u || typeof u !== 'object' || Array.isArray(u)) return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(u as Record<string, unknown>)) {
    out[k] = unwrapArg(v)
  }
  return out
}

export function processHookPayload(payload: Record<string, unknown>, pluginDataDir = getPluginDataDir()): Record<string, unknown> {
  const eventName = String(payload.hookEventName ?? '')
  const convId = String(payload.conversationId ?? '')
  const now = Date.now()

  if (convId) {
    const idx = readLiveIndex(pluginDataDir)
    const prevConv = idx.conversations[convId] ?? { conversationId: convId, updatedAt: now }
    idx.conversations[convId] = {
      ...prevConv,
      conversationId: convId,
      workspacePaths: Array.isArray(payload.workspacePaths) ? payload.workspacePaths.map(String) : prevConv.workspacePaths,
      transcriptPath: typeof payload.transcriptPath === 'string' ? payload.transcriptPath : prevConv.transcriptPath,
      modelName: typeof payload.modelName === 'string' ? payload.modelName : prevConv.modelName,
      cwd: typeof payload.cwd === 'string' ? payload.cwd : prevConv.cwd,
      lastUserInput: typeof payload.lastUserInput === 'string' ? payload.lastUserInput : prevConv.lastUserInput,
      updatedAt: now,
    }

    if (eventName === 'PreToolUse' || eventName === 'PostToolUse') {
      const tc = (payload.toolCall && typeof payload.toolCall === 'object' ? payload.toolCall : {}) as Record<string, unknown>
      const tcId = String(tc.id ?? `${convId}-${payload.stepIdx ?? now}`)
      const tName = String(tc.name ?? '')
      const args = unwrapRecord(tc.args)
      const dshTool = normalizeDshToolName(tName, args)

      if (dshTool) {
        const innerArgs = tName === 'call_mcp_tool' ? unwrapRecord(args.Arguments ?? args.arguments) : args
        const prevCall = idx.dshCalls[tcId]
        if (eventName === 'PreToolUse') {
          idx.dshCalls[tcId] = {
            toolCallId: tcId,
            conversationId: convId,
            toolName: dshTool,
            task: typeof innerArgs.task === 'string' ? innerArgs.task : prevCall?.task,
            cwd: typeof innerArgs.cwd === 'string' ? innerArgs.cwd : (typeof payload.cwd === 'string' ? payload.cwd : prevCall?.cwd),
            model: typeof innerArgs.model === 'string' ? innerArgs.model : prevCall?.model,
            provider: typeof innerArgs.provider === 'string' ? innerArgs.provider : prevCall?.provider,
            permissionMode: typeof innerArgs.permission_mode === 'string' ? innerArgs.permission_mode : prevCall?.permissionMode,
            reasoningEffort: typeof innerArgs.reasoning_effort === 'string' ? innerArgs.reasoning_effort : prevCall?.reasoningEffort,
            sessionId: typeof innerArgs.session_id === 'string' ? innerArgs.session_id : prevCall?.sessionId,
            jobId: typeof innerArgs.job_id === 'string' ? innerArgs.job_id : prevCall?.jobId,
            startedAt: prevCall?.startedAt ?? now,
            status: 'running',
          }
        } else {
          const errStr = typeof payload.error === 'string' && payload.error ? payload.error : undefined
          const resultRaw = typeof payload.toolResult === 'string' ? payload.toolResult : ''
          const parsedRes = parseDshMcpResultBody(resultRaw)
          const resState = String(parsedRes?.state ?? '')
          idx.dshCalls[tcId] = {
            ...(prevCall ?? {
              toolCallId: tcId,
              conversationId: convId,
              toolName: dshTool,
              startedAt: now,
            }),
            sessionId: typeof parsedRes?.session_id === 'string' ? parsedRes.session_id : prevCall?.sessionId,
            jobId: typeof parsedRes?.job_id === 'string' ? parsedRes.job_id : prevCall?.jobId,
            endedAt: now,
            status: errStr || resState === 'failed' ? 'failed' : resState === 'running' ? 'running' : 'finished',
            ...(errStr ? { error: errStr } : {}),
          }
        }
      }
    }

    pruneIndex(idx)
    writeLiveIndexAtomic(pluginDataDir, idx)
  }

  if (eventName === 'PreToolUse') return { decision: 'allow' }
  return {}
}

function main(): void {
  try {
    const raw = readFileSync(0, 'utf8').trim()
    if (!raw) {
      process.stdout.write('{}\n')
      return
    }
    const payload = JSON.parse(raw) as Record<string, unknown>
    const out = processHookPayload(payload)
    process.stdout.write(JSON.stringify(out) + '\n')
  } catch {
    process.stdout.write('{}\n')
  }
}

const isEntrypoint = process.argv[1]?.endsWith('track-context.mjs') || process.argv[1]?.endsWith('trackContext.ts')
if (isEntrypoint) {
  main()
}
