import type { App } from '@modelcontextprotocol/ext-apps'
import { useEffect, useMemo, useState } from 'react'
import { fmtDateTime, fmtDuration, fmtPct, fmtTimeShort, fmtTokens } from '../../shared/categories.js'
import { t } from '../../shared/i18n.js'
import { formatCost } from '../../shared/pricing.js'
import type {
  CostCurrency,
  DshMcpCallRecord,
  DshSessionDetail,
  DshSummaryPreview,
  Locale,
} from '../../shared/types.js'
import { CommandExecutionsCard, ContextBrowserCard, FileActivityCard } from './DetailCards.js'
import { TimelineCard } from './TimelineCard.js'
import { StackedCompositionBar, TimingDonutCard, TokenDonutCard } from './shared.js'

export function DshMcpView({
  app,
  locale,
  currency,
  sessionDshCalls,
  initialDshSessionId,
  onOpenDshAsMainSession,
}: {
  app: App
  locale: Locale
  currency: CostCurrency
  sessionDshCalls: DshMcpCallRecord[]
  initialDshSessionId?: string | null
  onOpenDshAsMainSession: (dshSessionId: string) => void
}) {
  const [scope, setScope] = useState<'session' | 'all'>(() =>
    sessionDshCalls.length > 0 ? 'session' : 'all',
  )
  const [allDshList, setAllDshList] = useState<DshSummaryPreview[]>([])
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialDshSessionId ?? null)
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null)
  const [detail, setDetail] = useState<DshSessionDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [subtab, setSubtab] = useState<'trace' | 'browser' | 'files' | 'cmds'>('trace')
  const [pinnedStep, setPinnedStep] = useState<number | null>(null)
  const [expandedTraceIds, setExpandedTraceIds] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    if (initialDshSessionId) {
      setSelectedSessionId(initialDshSessionId)
      const hit = sessionDshCalls.find(c => c.sessionId === initialDshSessionId)
      if (hit) setSelectedCallId(hit.id)
    } else if (sessionDshCalls.length > 0 && !selectedCallId) {
      setSelectedCallId(sessionDshCalls[0].id)
      setSelectedSessionId(sessionDshCalls[0].sessionId ?? null)
    }
  }, [initialDshSessionId, sessionDshCalls])

  useEffect(() => {
    if (scope !== 'all') return
    let alive = true
    void app
      .callServerTool({ name: 'agy_ctx_dsh_session', arguments: { listOnly: true } })
      .then(res => {
        if (!alive) return
        const sc = res.structuredContent as { sessions?: DshSummaryPreview[] } | undefined
        const list = sc?.sessions ?? []
        setAllDshList(list)
        if (!selectedSessionId && list.length > 0) {
          setSelectedSessionId(list[0].sessionId)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [app, scope])

  const activeCall = useMemo(
    () => sessionDshCalls.find(c => c.id === selectedCallId) ?? null,
    [sessionDshCalls, selectedCallId],
  )

  const targetSessionId = activeCall?.sessionId ?? selectedSessionId

  useEffect(() => {
    if (!targetSessionId) {
      setDetail(null)
      return
    }
    let alive = true
    setLoading(true)
    void app
      .callServerTool({
        name: 'agy_ctx_dsh_session',
        arguments: { sessionId: targetSessionId, cwd: activeCall?.cwd },
      })
      .then(res => {
        if (!alive) return
        const sc = res.structuredContent as { detail?: DshSessionDetail | null } | undefined
        setDetail(sc?.detail ?? null)
      })
      .catch(() => {
        if (alive) setDetail(null)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [app, targetSessionId, activeCall?.cwd])

  const traceItems = useMemo(() => {
    if (!detail) return []
    return detail.browserItems.filter(it => it.cat === 'tool' || it.cat === 'assistant' || it.cat === 'user')
  }, [detail])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ac-card">
        <div className="ac-card-hdr">
          <span className="ac-card-title">{t(locale, 'dsh.title')}</span>
          <div className="ac-pills">
            <button className={`ac-pill ${scope === 'session' ? 'on' : ''}`} onClick={() => setScope('session')}>
              {t(locale, 'dsh.scopeSession')} ({sessionDshCalls.length})
            </button>
            <button className={`ac-pill ${scope === 'all' ? 'on' : ''}`} onClick={() => setScope('all')}>
              {t(locale, 'dsh.scopeAll')}
            </button>
          </div>
        </div>

        <div className="ac-dsh-split">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 680, overflowY: 'auto' }}>
            {scope === 'session' ? (
              sessionDshCalls.length === 0 ? (
                <div className="ac-empty">{t(locale, 'dsh.empty')}</div>
              ) : (
                sessionDshCalls.map(c => {
                  const selected = c.id === selectedCallId
                  return (
                    <button
                      key={c.id}
                      className={`ac-dsh-item ${selected ? 'selected' : ''}`}
                      onClick={() => {
                        setSelectedCallId(c.id)
                        setSelectedSessionId(c.sessionId ?? null)
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong>{c.toolName}</strong>
                        <span className={`ac-status-pill ac-status-${c.state}`}>{c.state}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--fg-0)', textAlign: 'left', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                        {c.task}
                      </div>
                      <div className="ac-card-sub">
                        #{c.step} · {c.dshSummary?.model || c.requestedModel || 'default'} ·{' '}
                        {c.elapsedSeconds !== undefined ? `${c.elapsedSeconds}s` : fmtTimeShort(c.startedAt)}
                      </div>
                      {c.dshSummary && (
                        <div className="ac-card-sub">
                          {c.dshSummary.steps} steps · {c.dshSummary.toolCalls} tools · {fmtTokens(c.dshSummary.billedTokens)} tok ·{' '}
                          {formatCost(c.dshSummary.costUsd, currency)}
                        </div>
                      )}
                    </button>
                  )
                })
              )
            ) : allDshList.length === 0 ? (
              <div className="ac-empty">{t(locale, 'dsh.noLog')}</div>
            ) : (
              allDshList.map(s => {
                const selected = s.sessionId === targetSessionId && !activeCall
                return (
                  <button
                    key={s.sessionId}
                    className={`ac-dsh-item ${selected ? 'selected' : ''}`}
                    onClick={() => {
                      setSelectedCallId(null)
                      setSelectedSessionId(s.sessionId)
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {s.title || s.sessionId}
                      </strong>
                      <span className="ac-card-sub">{fmtTokens(s.billedTokens)}</span>
                    </div>
                    <div className="ac-card-sub">
                      {s.model || 'unknown'} · {s.steps} steps · {s.toolCalls} tools · {formatCost(s.costUsd, currency)}
                    </div>
                  </button>
                )
              })
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
            {activeCall && (
              <div className="ac-card">
                <div className="ac-card-hdr">
                  <span className="ac-card-title">
                    {activeCall.jobId || activeCall.toolName}
                    <span className={`ac-status-pill ac-status-${activeCall.state}`}>{activeCall.state}</span>
                  </span>
                  <span className="ac-card-sub">
                    {activeCall.sessionId ? `session: ${activeCall.sessionId}` : ''} · {fmtDateTime(activeCall.startedAt)}
                  </span>
                </div>
                {activeCall.state === 'running' && activeCall.sessionId && (
                  <div className="ac-card-sub" style={{ color: 'var(--accent)' }}>
                    {t(locale, 'dsh.livePending')}
                  </div>
                )}
                <div>
                  <div style={{ fontWeight: 600, fontSize: 11, marginBottom: 4 }}>{t(locale, 'dsh.promptTitle')}</div>
                  <pre className="ac-code">{activeCall.task}</pre>
                </div>
                {(activeCall.answer || activeCall.answerPreview || activeCall.errors?.length) && (
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 11, marginBottom: 4 }}>{t(locale, 'dsh.answerTitle')}</div>
                    <pre className="ac-code">
                      {activeCall.answer || activeCall.answerPreview || activeCall.errors?.join('\n')}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {loading ? (
              <div className="ac-card">
                <div className="ac-empty">Loading DSH session internals...</div>
              </div>
            ) : !detail ? (
              <div className="ac-card">
                <div className="ac-empty">{t(locale, 'dsh.noLog')}</div>
              </div>
            ) : (
              <>
                <div className="ac-card">
                  <div className="ac-card-hdr">
                    <span className="ac-card-title">
                      {detail.title || detail.id}
                      <span className="ac-card-sub">({detail.provider ? `${detail.provider} · ` : ''}{detail.model ?? 'unknown'})</span>
                    </span>
                    <button className="ac-btn sm" onClick={() => onOpenDshAsMainSession(detail.id)}>
                      {t(locale, 'dsh.openFullSession')}
                    </button>
                  </div>
                  <div className="ac-kpi-grid">
                    <div className="ac-stat">
                      <span className="ac-stat-lbl">{t(locale, 'stats.steps')}</span>
                      <span className="ac-stat-val">{detail.steps}</span>
                      <span className="ac-stat-sub">{t(locale, 'stats.turns')}: {detail.turns}</span>
                    </div>
                    <div className="ac-stat">
                      <span className="ac-stat-lbl">{t(locale, 'stats.toolCalls')}</span>
                      <span className="ac-stat-val">{detail.toolCalls}</span>
                      <span className="ac-stat-sub">{t(locale, 'timing.total')}: {fmtDuration(detail.timing.wallMs)}</span>
                    </div>
                    <div className="ac-stat">
                      <span className="ac-stat-lbl">{t(locale, 'tokens.total')}</span>
                      <span className="ac-stat-val">{fmtTokens(detail.tokens.totalBilledTokens)}</span>
                      <span className="ac-stat-sub">{t(locale, 'stats.cacheHit')}: {fmtPct(detail.tokens.cacheHitRate)}</span>
                    </div>
                    <div className="ac-stat">
                      <span className="ac-stat-lbl">{t(locale, 'stats.cost')}</span>
                      <span className="ac-stat-val">{formatCost(detail.costUsd, currency)}</span>
                      <span className="ac-stat-sub">{fmtTokens(detail.current.total)} / {fmtTokens(detail.contextWindow)}</span>
                    </div>
                  </div>
                  <StackedCompositionBar
                    locale={locale}
                    categories={{
                      system: detail.current.system,
                      tools: detail.current.tools,
                      user: detail.current.user,
                      inject: detail.current.inject,
                      skill: detail.current.skill,
                      assistant: detail.current.assistant,
                      tool: detail.current.tool,
                    }}
                    contextWindow={detail.contextWindow}
                    maxOutputTokens={detail.maxOutputTokens}
                    total={detail.current.total}
                  />
                </div>

                <div className="ac-grid-2">
                  <TokenDonutCard
                    locale={locale}
                    byRing={detail.tokens.byRing}
                    totalBilled={detail.tokens.totalBilledTokens}
                    cacheHitRate={detail.tokens.cacheHitRate}
                  />
                  <TimingDonutCard
                    locale={locale}
                    wallMs={detail.timing.wallMs}
                    modelMs={detail.timing.modelMs}
                    toolsMs={detail.timing.toolsMs}
                    otherMs={detail.timing.otherMs}
                    avgTps={detail.timing.avgTps}
                  />
                </div>

                <TimelineCard
                  locale={locale}
                  requests={detail.requests}
                  pinnedStep={pinnedStep}
                  onSelectStep={setPinnedStep}
                />

                <div className="ac-card">
                  <div className="ac-card-hdr">
                    <div className="ac-pills">
                      <button className={`ac-pill ${subtab === 'trace' ? 'on' : ''}`} onClick={() => setSubtab('trace')}>
                        {t(locale, 'dsh.subtabTrace')} ({traceItems.length})
                      </button>
                      <button className={`ac-pill ${subtab === 'browser' ? 'on' : ''}`} onClick={() => setSubtab('browser')}>
                        {t(locale, 'dsh.subtabBrowser')} ({detail.browserItems.length})
                      </button>
                      <button className={`ac-pill ${subtab === 'files' ? 'on' : ''}`} onClick={() => setSubtab('files')}>
                        {t(locale, 'dsh.subtabFiles')} ({detail.files.length})
                      </button>
                      <button className={`ac-pill ${subtab === 'cmds' ? 'on' : ''}`} onClick={() => setSubtab('cmds')}>
                        {t(locale, 'dsh.subtabCmds')} ({detail.commands.length})
                      </button>
                    </div>
                  </div>

                  {subtab === 'trace' && (
                    <div className="ac-browser-list">
                      {traceItems.map(it => {
                        const open = expandedTraceIds.has(it.id)
                        return (
                          <div key={it.id} className="ac-row-item">
                            <div
                              className="ac-row-top"
                              onClick={() =>
                                setExpandedTraceIds(prev => {
                                  const next = new Set(prev)
                                  if (next.has(it.id)) next.delete(it.id)
                                  else next.add(it.id)
                                  return next
                                })
                              }
                            >
                              <div className="ac-row-title">
                                <span>{open ? '▾' : '▸'}</span>
                                <span className="ac-status-pill ac-status-idle">{it.cat}</span>
                                <strong>{it.title}</strong>
                                {it.subtitle && <span className="ac-card-sub">{it.subtitle}</span>}
                                {it.toolStatus && (
                                  <span className={`ac-status-pill ac-status-${it.toolStatus}`}>{it.toolStatus}</span>
                                )}
                              </div>
                              <div className="ac-row-meta">
                                <span>#{it.step}</span>
                                <span>{fmtTokens(it.tokens)}</span>
                              </div>
                            </div>
                            {open && <pre className="ac-code">{it.preview}</pre>}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {subtab === 'browser' && (
                  <ContextBrowserCard
                    app={app}
                    locale={locale}
                    sessionId={detail.id}
                    sessionKind="dsh"
                    items={detail.browserItems}
                    pinnedStep={pinnedStep}
                    onClearPin={() => setPinnedStep(null)}
                  />
                )}

                {subtab === 'files' && <FileActivityCard app={app} locale={locale} files={detail.files} />}
                {subtab === 'cmds' && (
                  <CommandExecutionsCard locale={locale} commands={detail.commands} programTally={detail.programTally} />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
