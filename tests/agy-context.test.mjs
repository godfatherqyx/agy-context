import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { zstdCompressSync } from 'node:zlib'

const ROOT = process.cwd()

function rpcCall(serverArgs, requests, envExtra = {}) {
  const input = requests.map(r => JSON.stringify(r)).join('\n') + '\n'
  const res = spawnSync(process.execPath, [join(ROOT, 'dist/mcp-server.mjs'), ...serverArgs], {
    input,
    encoding: 'utf8',
    env: { ...process.env, ...envExtra },
  })
  assert.equal(res.status, 0, `server exited ${res.status}: ${res.stderr}`)
  return res.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
}

function createFixtures() {
  const base = mkdtempSync(join(tmpdir(), 'agy-ctx-fixture-'))
  const dshHome = join(base, 'dsh-home')
  const agyHome = join(base, 'agy-home')
  const pluginData = join(base, 'plugin-data')
  mkdirSync(pluginData, { recursive: true })

  // 1. Multi-frame zstd DSH V4 session log
  const dshSessionId = 'session-test-dsh-001'
  const dshDir = join(dshHome, 'sessions', '--tmp-workspace--', dshSessionId)
  mkdirSync(dshDir, { recursive: true })

  const t0 = 1795689770000
  const frames = [
    [
      { type: 'session', version: 4, id: dshSessionId, createdAt: t0, cwd: '/tmp/workspace', delegationDepth: 0 },
      { type: 'session/title', seq: 2, time: t0 + 50, data: { title: 'Inspect project tests' } },
      {
        type: 'request/header',
        seq: 3,
        time: t0 + 100,
        data: {
          header: {
            config: { provider: 'deepseek', model: 'deepseek-v4', maxTokens: 64000 },
            tools: [
              { name: 'bash', description: 'Run a shell command', parameters: { type: 'object' } },
              { name: 'read', description: 'Read a file', parameters: { type: 'object' } },
            ],
          },
        },
      },
      { type: 'request/context', seq: 4, time: t0 + 110, data: { provider: 'deepseek', model: 'deepseek-v4', contextWindow: 1000000 } },
    ],
    [
      { type: 'turn/start', seq: 5, time: t0 + 120, data: { turn: 1 } },
      { type: 'step/start', seq: 6, time: t0 + 130, data: { turn: 1, step: 1 } },
      {
        type: 'system/message',
        seq: 7,
        time: t0 + 140,
        data: { message: { role: 'system', content: [{ type: 'text', text: 'You are DeepSeek Harness coding agent.' }] } },
      },
      {
        type: 'user/message',
        seq: 8,
        time: t0 + 150,
        data: { message: { role: 'user', content: [{ type: 'text', text: 'Run tests in /tmp/workspace' }] } },
      },
    ],
    [
      {
        type: 'assistant/message',
        seq: 9,
        time: t0 + 900,
        data: {
          turn: 1,
          step: 1,
          usage: { inputTokens: 420, cacheReadTokens: 1200, cacheWriteTokens: 0, outputTokens: 85, totalTokens: 1705 },
          message: {
            role: 'assistant',
            content: [
              { type: 'reasoning', text: 'Let me run the test command first.' },
              { type: 'tool-call', id: 'call_bash_1', name: 'bash', arguments: '{"command":"npm test"}' },
            ],
          },
        },
      },
      { type: 'tool/call', seq: 10, time: t0 + 905, data: { turn: 1, step: 1, callId: 'call_bash_1', name: 'bash', arguments: '{"command":"npm test"}' } },
      {
        type: 'tool/result',
        seq: 11,
        time: t0 + 1450,
        data: {
          turn: 1,
          step: 1,
          message: { role: 'tool', toolCallId: 'call_bash_1', isError: false, content: [{ type: 'text', text: 'Command exited with code 0\nAll tests passed' }] },
        },
      },
      { type: 'step/end', seq: 12, time: t0 + 1460, data: { turn: 1, step: 1 } },
    ],
    [
      { type: 'step/start', seq: 13, time: t0 + 1500, data: { turn: 1, step: 2 } },
      {
        type: 'assistant/message',
        seq: 14,
        time: t0 + 2100,
        data: {
          turn: 1,
          step: 2,
          usage: { inputTokens: 180, cacheReadTokens: 1700, cacheWriteTokens: 0, outputTokens: 60, totalTokens: 1940 },
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'Tests passed cleanly.' }],
          },
        },
      },
      { type: 'step/end', seq: 15, time: t0 + 2110, data: { turn: 1, step: 2 } },
      { type: 'turn/end', seq: 16, time: t0 + 2120, data: { turn: 1, reason: { kind: 'completed' } } },
    ],
  ]

  const multiFrameBuf = Buffer.concat(
    frames.map(group => zstdCompressSync(Buffer.from(group.map(ev => JSON.stringify(ev)).join('\n') + '\n', 'utf8'))),
  )
  writeFileSync(join(dshDir, 'session.v4.jsonl.zstd'), multiFrameBuf)

  // 2. Antigravity transcript.jsonl + transcript_full.jsonl with parallel calls, CHECKPOINT, and DSH MCP link
  const convId = 'conv-test-001'
  const logsDir = join(agyHome, 'brain', convId, '.system_generated', 'logs')
  mkdirSync(logsDir, { recursive: true })

  const compactRows = [
    {
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: '2026-11-27T12:00:00Z',
      content: '<USER_REQUEST>\nDelegate verification to DSH and summarize.\n</USER_REQUEST>',
    },
    {
      step_index: 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-11-27T12:00:02Z',
      model: 'gemini-4-neon-high',
      input_tokens: 1200,
      cache_read_tokens: 4800,
      output_tokens: 180,
      thinking: 'Read README and call DSH MCP in parallel.',
      content: '',
      tool_calls: [
        { name: 'read_file', args: { Path: '"/tmp/workspace/README.md"' } },
        {
          name: 'call_mcp_tool',
          args: {
            ServerName: '"deepseek-harness"',
            ToolName: '"dsh_run"',
            Arguments: JSON.stringify({ cwd: '/tmp/workspace', task: 'Run tests in /tmp/workspace' }),
          },
        },
      ],
    },
    {
      step_index: 2,
      source: 'MODEL',
      type: 'GENERIC',
      status: 'DONE',
      created_at: '2026-11-27T12:00:03Z',
      content: 'Created At: 2026-11-27T20:00:02+08:00\nCompleted At: 2026-11-27T20:00:03+08:00\nShowing lines 1-5 of 5\n1: # Demo Workspace',
    },
    {
      step_index: 3,
      source: 'MODEL',
      type: 'GENERIC',
      status: 'DONE',
      created_at: '2026-11-27T12:00:06Z',
      content:
        'Created At: 2026-11-27T20:00:02+08:00\nCompleted At: 2026-11-27T20:00:06+08:00\n' +
        JSON.stringify({
          job_id: 'dsh-job-001',
          state: 'finished',
          session_id: dshSessionId,
          cwd: '/tmp/workspace',
          model: 'deepseek-v4',
          provider: 'deepseek',
          elapsed_seconds: 3.5,
          answer: 'Tests passed cleanly.',
        }),
    },
    {
      step_index: 4,
      source: 'SYSTEM',
      type: 'CHECKPOINT',
      status: 'DONE',
      created_at: '2026-11-27T12:00:07Z',
      input_tokens: 500,
      cache_read_tokens: 2000,
      output_tokens: 120,
      content: '# Resuming from a compaction\nSummary of prior steps.',
    },
    {
      step_index: 5,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-11-27T12:00:09Z',
      model: 'gemini-4-neon-high',
      input_tokens: 600,
      cache_read_tokens: 2500,
      output_tokens: 90,
      content: 'DSH verification succeeded.',
      tool_calls: [{ name: 'run_command', args: { CommandLine: '"git status --short"' } }],
    },
    {
      step_index: 6,
      source: 'MODEL',
      type: 'GENERIC',
      status: 'DONE',
      created_at: '2026-11-27T12:00:10Z',
      content: 'Created At: 2026-11-27T20:00:09+08:00\nCompleted At: 2026-11-27T20:00:10+08:00\nCommand exited with code 0.\nM README.md',
    },
  ]

  const jsonl = compactRows.map(r => JSON.stringify(r)).join('\n') + '\n'
  writeFileSync(join(logsDir, 'transcript.jsonl'), jsonl, 'utf8')
  writeFileSync(join(logsDir, 'transcript_full.jsonl'), jsonl, 'utf8')

  return { base, dshHome, agyHome, pluginData, dshSessionId, convId }
}

test('DSH V4 multi-frame zstd parser decodes multi-frame session completely', () => {
  const fx = createFixtures()
  try {
    const res = rpcCall(
      [],
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'agy_ctx_dsh_session',
            arguments: { sessionId: fx.dshSessionId },
          },
        },
      ],
      { DSH_HOME: fx.dshHome, AGY_HOME: fx.agyHome, PLUGIN_DATA: fx.pluginData },
    )
    assert.equal(res.length, 2)
    const detail = res[1].result.structuredContent.detail
    assert.ok(detail, 'DSH session detail should be returned')
    assert.equal(detail.steps, 2)
    assert.equal(detail.toolCalls, 1)
    assert.ok(detail.tokens.totalBilledTokens > 0, 'billed tokens > 0')
    assert.ok(detail.current.system > 0, 'system tokens > 0')
    assert.ok(detail.current.tools > 0, 'tools schema tokens > 0')
    assert.ok(detail.current.assistant > 0, 'assistant tokens > 0')
    assert.ok(detail.current.tool > 0, 'tool result tokens > 0')
    assert.equal(detail.commands.length, 1)
    assert.equal(detail.commands[0].exitCode, 0)
    assert.ok(Array.isArray(detail.trajectory) && detail.trajectory.length >= 4, 'DSH trajectory populated')
    assert.deepEqual(
      detail.trajectory.map(s => s.kind),
      ['user', 'thinking', 'tool', 'assistant'],
      'DSH trajectory preserves chronological execution order',
    )
  } finally {
    rmSync(fx.base, { recursive: true, force: true })
  }
})

test('Antigravity transcript parser + DSH MCP linker pairs parallel calls & checkpoints', () => {
  const fx = createFixtures()
  try {
    const res = rpcCall(
      [],
      [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'agy_ctx_session_detail',
            arguments: { sessionId: fx.convId, kind: 'antigravity' },
          },
        },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'agy_ctx_step_content',
            arguments: { sessionId: fx.convId, itemId: 'agy-step-3' },
          },
        },
      ],
      { DSH_HOME: fx.dshHome, AGY_HOME: fx.agyHome, PLUGIN_DATA: fx.pluginData },
    )
    const snap = res[0].result.structuredContent.snapshot
    assert.ok(snap, 'snapshot returned')
    assert.equal(snap.compactions, 1, 'CHECKPOINT compaction detected')
    assert.equal(snap.dshCalls.length, 1, '1 linked DSH MCP call')
    assert.equal(snap.dshCalls[0].sessionId, fx.dshSessionId)
    assert.equal(snap.dshCalls[0].dshSummary.steps, 2)
    assert.ok(
      snap.fleet.nodes.some(n => n.kind === 'dsh' && n.dshSessionId === fx.dshSessionId),
      'Fleet includes linked DSH MCP worker node',
    )
    assert.equal(snap.commands.length, 1)
    assert.ok(Array.isArray(snap.trajectory) && snap.trajectory.length >= 6, 'Antigravity trajectory populated')
    const trajKinds = snap.trajectory.map(s => s.kind)
    assert.ok(trajKinds.includes('user'), 'trajectory has user')
    assert.ok(trajKinds.includes('thinking'), 'trajectory has thinking')
    assert.ok(trajKinds.includes('tool'), 'trajectory has tool')
    assert.ok(trajKinds.includes('dsh'), 'trajectory has dsh')
    assert.ok(trajKinds.includes('compaction'), 'trajectory has compaction')
    assert.ok(trajKinds.includes('assistant'), 'trajectory has assistant')
    const dshTraj = snap.trajectory.find(s => s.kind === 'dsh')
    assert.equal(dshTraj.dshSessionId, fx.dshSessionId)
    assert.equal(dshTraj.dshSteps, 2)

    const step3 = res[1].result.structuredContent
    assert.equal(step3.title, 'call_mcp_tool')
    assert.ok(step3.args && step3.args.includes('deepseek-harness'), 'positional args recovered for parallel step 3')
  } finally {
    rmSync(fx.base, { recursive: true, force: true })
  }
})

test('MCP server exposes required entrypoint _meta, app-only visibility, and valid HTML resource', () => {
  const fx = createFixtures()
  try {
    const res = rpcCall(
      [],
      [
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        { jsonrpc: '2.0', id: 2, method: 'resources/list', params: {} },
        { jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'ui://agy-context/app.html' } },
        { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'open_context_dashboard', arguments: {} } },
        { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'open_context_insights', arguments: {} } },
        { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'agy_ctx_overview', arguments: { range: '30d' } } },
      ],
      { DSH_HOME: fx.dshHome, AGY_HOME: fx.agyHome, PLUGIN_DATA: fx.pluginData },
    )

    const tools = res[0].result.tools
    const dash = tools.find(t => t.name === 'open_context_dashboard')
    const insights = tools.find(t => t.name === 'open_context_insights')
    assert.equal(dash._meta.ui.resourceUri, 'ui://agy-context/app.html')
    assert.equal(dash._meta['com.google.antigravity/ui'].entrypoints[0].type, 'aux_pane')
    assert.equal(insights._meta['com.google.antigravity/ui'].entrypoints[0].type, 'global')
    for (const appTool of tools.filter(t => t.name.startsWith('agy_ctx_'))) {
      assert.deepEqual(appTool._meta.ui.visibility, ['app'])
    }

    const htmlRes = res[2].result.contents[0]
    assert.equal(htmlRes.mimeType, 'text/html;profile=mcp-app')
    assert.ok(htmlRes.text.includes('<div id="root"></div>'))
    assert.ok(htmlRes.text.length < 2 * 1024 * 1024, 'HTML bundle under 2 MiB')

    assert.equal(res[3].result.structuredContent.initialTab, 'context')
    assert.equal(res[4].result.structuredContent.initialTab, 'insights')
    assert.equal(res[5].result.structuredContent.kpis.sessionCount, 2)
  } finally {
    rmSync(fx.base, { recursive: true, force: true })
  }
})

test('Hook script handles SessionStart, PreToolUse, PostToolUse, Stop and tracks live DSH calls', () => {
  const tmpData = mkdtempSync(join(tmpdir(), 'agy-hook-test-'))
  try {
    const runHook = payload => {
      const r = spawnSync(process.execPath, [join(ROOT, 'dist/track-context.mjs')], {
        input: JSON.stringify(payload),
        encoding: 'utf8',
        env: { ...process.env, PLUGIN_DATA: tmpData },
      })
      assert.equal(r.status, 0, r.stderr)
      return JSON.parse(r.stdout.trim())
    }

    assert.deepEqual(
      runHook({ hookEventName: 'SessionStart', conversationId: 'conv-1', modelName: 'gemini-4' }),
      {},
    )
    const pre = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-1',
      toolCall: {
        id: 'tc-99',
        name: 'call_mcp_tool',
        args: {
          ServerName: '"deepseek-harness"',
          ToolName: '"dsh_run"',
          Arguments: JSON.stringify({ task: 'Inspect repo', cwd: '/tmp/workspace' }),
        },
      },
    })
    assert.equal(pre.decision, 'allow')

    const liveIdx = JSON.parse(readFileSync(join(tmpData, 'live-index.json'), 'utf8'))
    assert.equal(liveIdx.dshCalls['tc-99'].status, 'running')
    assert.equal(liveIdx.dshCalls['tc-99'].task, 'Inspect repo')

    assert.deepEqual(
      runHook({
        hookEventName: 'PostToolUse',
        conversationId: 'conv-1',
        toolCall: {
          id: 'tc-99',
          name: 'call_mcp_tool',
          args: { ServerName: 'deepseek-harness', ToolName: 'dsh_run' },
        },
        toolResult: '{"job_id":"dsh-abc","session_id":"session-123","state":"finished"}',
      }),
      {},
    )
    const liveIdxAfter = JSON.parse(readFileSync(join(tmpData, 'live-index.json'), 'utf8'))
    assert.equal(liveIdxAfter.dshCalls['tc-99'].status, 'finished')
    assert.equal(liveIdxAfter.dshCalls['tc-99'].sessionId, 'session-123')

    assert.deepEqual(runHook({ hookEventName: 'Stop', conversationId: 'conv-1' }), {})
  } finally {
    rmSync(tmpData, { recursive: true, force: true })
  }
})

test('Multi-day sessions attribute only today usage to today range and historical usage to prior days', () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-multiday-test-'))
  const dshHome = join(base, 'dsh-home')
  const agyHome = join(base, 'agy-home')
  const pluginData = join(base, 'plugin-data')
  mkdirSync(pluginData, { recursive: true })

  const now = Date.now()
  const todayNoon = new Date(now)
  todayNoon.setHours(12, 0, 0, 0)
  const yesterdayNoon = new Date(todayNoon.getTime() - 86_400_000)

  const fmtLocalDay = d => {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${dd}`
  }
  const todayKey = fmtLocalDay(todayNoon)
  const yesterdayKey = fmtLocalDay(yesterdayNoon)

  try {
    // Multi-day Antigravity session: 57,500 tokens yesterday, 2,600 tokens today (total 60,100)
    const convId = 'conv-multiday-01'
    const logsDir = join(agyHome, 'brain', convId, '.system_generated', 'logs')
    mkdirSync(logsDir, { recursive: true })
    const yTs = yesterdayNoon.toISOString()
    const tTs = todayNoon.toISOString()

    const agyRows = [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: yTs,
        content: '<USER_REQUEST>\nYesterday work\n</USER_REQUEST>',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: yTs,
        model: 'gemini-2.5-pro',
        input_tokens: 10000,
        cache_read_tokens: 40000,
        output_tokens: 2000,
        content: 'Yesterday response',
      },
      {
        step_index: 2,
        source: 'SYSTEM',
        type: 'CHECKPOINT',
        status: 'DONE',
        created_at: yTs,
        input_tokens: 1000,
        cache_read_tokens: 4000,
        output_tokens: 500,
        content: 'Checkpoint summary',
      },
      {
        step_index: 3,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: tTs,
        content: '<USER_REQUEST>\nToday follow-up\n</USER_REQUEST>',
      },
      {
        step_index: 4,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: tTs,
        model: 'gemini-2.5-pro',
        input_tokens: 500,
        cache_read_tokens: 2000,
        output_tokens: 100,
        content: 'Today response',
      },
    ]
    const agyJsonl = agyRows.map(r => JSON.stringify(r)).join('\n') + '\n'
    writeFileSync(join(logsDir, 'transcript.jsonl'), agyJsonl, 'utf8')
    writeFileSync(join(logsDir, 'transcript_full.jsonl'), agyJsonl, 'utf8')

    // Multi-day DSH V4 session: 15,000 tokens yesterday, 1,200 tokens today (total 16,200)
    const dshSid = 'dsh-multiday-01'
    const dshDir = join(dshHome, 'sessions', '--tmp-workspace--', dshSid)
    mkdirSync(dshDir, { recursive: true })
    const yMs = yesterdayNoon.getTime()
    const tMs = todayNoon.getTime()
    const dshEvents = [
      { type: 'session', version: 4, id: dshSid, createdAt: yMs, cwd: '/tmp/workspace' },
      { type: 'request/header', seq: 2, time: yMs + 10, data: { header: { config: { provider: 'deepseek', model: 'deepseek-v4' }, tools: [] } } },
      { type: 'turn/start', seq: 3, time: yMs + 20, data: { turn: 1 } },
      {
        type: 'assistant/message',
        seq: 4,
        time: yMs + 500,
        data: {
          turn: 1,
          step: 1,
          usage: { inputTokens: 2000, cacheReadTokens: 12000, cacheWriteTokens: 0, outputTokens: 1000 },
          message: { role: 'assistant', content: [{ type: 'text', text: 'Yesterday DSH reply' }] },
        },
      },
      { type: 'turn/start', seq: 5, time: tMs, data: { turn: 2 } },
      {
        type: 'assistant/message',
        seq: 6,
        time: tMs + 400,
        data: {
          turn: 2,
          step: 2,
          usage: { inputTokens: 200, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 100 },
          message: { role: 'assistant', content: [{ type: 'text', text: 'Today DSH reply' }] },
        },
      },
    ]
    const dshBuf = zstdCompressSync(Buffer.from(dshEvents.map(e => JSON.stringify(e)).join('\n') + '\n', 'utf8'))
    writeFileSync(join(dshDir, 'session.v4.jsonl.zstd'), dshBuf)

    const res = rpcCall(
      [],
      [
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agy_ctx_overview', arguments: { range: 'today' } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'agy_ctx_overview', arguments: { range: 'today', day: yesterdayKey } } },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'agy_ctx_overview', arguments: { range: 'all' } } },
      ],
      { DSH_HOME: dshHome, AGY_HOME: agyHome, PLUGIN_DATA: pluginData },
    )

    const todayOv = res[0].result.structuredContent
    assert.equal(todayOv.kpis.billedTokens, 3800, 'today KPI should only sum today requests (2600 + 1200)')
    const todayAgy = todayOv.sessions.find(s => s.id === convId)
    const todayDsh = todayOv.sessions.find(s => s.id === dshSid)
    assert.equal(todayAgy.billedTokens, 2600)
    assert.equal(todayAgy.lifetimeBilledTokens, 60100)
    assert.equal(todayDsh.billedTokens, 1200)
    assert.equal(todayDsh.lifetimeBilledTokens, 16200)

    const bucketToday = todayOv.daily7d.find(b => b.day === todayKey)
    const bucketYesterday = todayOv.daily7d.find(b => b.day === yesterdayKey)
    assert.equal(bucketToday.tokens, 3800)
    assert.equal(bucketYesterday.tokens, 72500)

    const yOv = res[1].result.structuredContent
    assert.equal(yOv.kpis.billedTokens, 72500)
    assert.equal(yOv.sessions.find(s => s.id === convId).billedTokens, 57500)
    assert.equal(yOv.sessions.find(s => s.id === dshSid).billedTokens, 15000)

    const allOv = res[2].result.structuredContent
    assert.equal(allOv.kpis.billedTokens, 76300)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('Persistent overview cache, revision unchanged fast-path, hostToday, and command descriptions work cleanly', () => {
  const fx = createFixtures()
  try {
    // Inject toolSummary on run_command in Antigravity fixture
    const tPath = join(fx.agyHome, 'brain', fx.convId, '.system_generated', 'logs', 'transcript.jsonl')
    const raw = readFileSync(tPath, 'utf8').replace(
      '{"CommandLine":"\\"git status --short\\""}',
      '{"CommandLine":"\\"git status --short\\"","toolSummary":"\\"Check git working tree\\""}',
    )
    writeFileSync(tPath, raw, 'utf8')
    writeFileSync(join(fx.agyHome, 'brain', fx.convId, '.system_generated', 'logs', 'transcript_full.jsonl'), raw, 'utf8')

    // 1. Initial calls populate overview-cache.v1.json and return revisions
    const r1 = rpcCall(
      [],
      [
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agy_ctx_overview', arguments: { range: 'all' } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'agy_ctx_session_detail', arguments: { sessionId: fx.convId, kind: 'antigravity' } } },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'agy_ctx_dsh_session', arguments: { listOnly: true } } },
      ],
      { DSH_HOME: fx.dshHome, AGY_HOME: fx.agyHome, PLUGIN_DATA: fx.pluginData },
    )

    const ov = r1[0].result.structuredContent
    assert.ok(ov.revision && typeof ov.revision === 'string', 'overview has revision')
    assert.ok(ov.hostToday && /^\d{4}-\d{2}-\d{2}$/.test(ov.hostToday), 'overview has hostToday')

    const snap = r1[1].result.structuredContent.snapshot
    assert.ok(snap.revision && typeof snap.revision === 'string', 'snapshot has revision')
    assert.equal(snap.commands[0].description, 'Check git working tree', 'command description captured from toolSummary')

    const dshList = r1[2].result.structuredContent.sessions
    assert.equal(dshList.length, 1)

    const cacheFile = join(fx.pluginData, 'overview-cache.v1.json')
    const diskCache = JSON.parse(readFileSync(cacheFile, 'utf8'))
    assert.equal(diskCache.version, 2)
    assert.ok(diskCache.entries[`antigravity:${fx.convId}`], 'Antigravity summary persisted to disk cache')
    assert.ok(diskCache.entries[`dsh:${fx.dshSessionId}`], 'DSH summary persisted to disk cache')

    // 2. Subsequent calls with matching revision return unchanged: true without full payload
    const r2 = rpcCall(
      [],
      [
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agy_ctx_overview', arguments: { range: 'all', revision: ov.revision } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'agy_ctx_session_detail', arguments: { sessionId: fx.convId, kind: 'antigravity', revision: snap.revision } } },
      ],
      { DSH_HOME: fx.dshHome, AGY_HOME: fx.agyHome, PLUGIN_DATA: fx.pluginData },
    )
    assert.equal(r2[0].result.structuredContent.unchanged, true)
    assert.equal(r2[0].result.structuredContent.revision, ov.revision)
    assert.equal(r2[1].result.structuredContent.unchanged, true)
    assert.equal(r2[1].result.structuredContent.revision, snap.revision)

    // 3. Modifying the transcript invalidates revision and returns fresh snapshot
    writeFileSync(
      tPath,
      raw +
        JSON.stringify({
          step_index: 7,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          status: 'DONE',
          created_at: '2026-11-27T12:00:15Z',
          model: 'gemini-4-neon-high',
          input_tokens: 100,
          cache_read_tokens: 900,
          output_tokens: 50,
          content: 'All done.',
        }) +
        '\n',
      'utf8',
    )
    const r3 = rpcCall(
      [],
      [
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agy_ctx_session_detail', arguments: { sessionId: fx.convId, kind: 'antigravity', revision: snap.revision } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'agy_ctx_overview', arguments: { range: 'all', revision: ov.revision } } },
      ],
      { DSH_HOME: fx.dshHome, AGY_HOME: fx.agyHome, PLUGIN_DATA: fx.pluginData },
    )
    assert.ok(r3[0].result.structuredContent.snapshot, 'updated file returns fresh snapshot')
    assert.notEqual(r3[0].result.structuredContent.snapshot.revision, snap.revision)
    assert.ok(r3[1].result.structuredContent.kpis, 'updated file invalidates overview revision')
    assert.notEqual(r3[1].result.structuredContent.revision, ov.revision)
  } finally {
    rmSync(fx.base, { recursive: true, force: true })
  }
})
