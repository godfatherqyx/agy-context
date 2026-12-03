import type { App } from '@modelcontextprotocol/ext-apps'
import { useMemo, useState } from 'react'
import { fmtDuration, fmtTimeShort, fmtTokens } from '../../shared/categories.js'
import { t } from '../../shared/i18n.js'
import type {
  DshSessionDetail,
  Locale,
  SessionKind,
  StepContentResponse,
  TrajectoryKind,
  TrajectoryStep,
} from '../../shared/types.js'
import { ContentViewer } from './MarkdownBlock.js'

const KIND_COLOR: Record<TrajectoryKind, string> = {
  user: 'var(--green)',
  thinking: 'var(--violet)',
  tool: 'var(--teal)',
  assistant: 'var(--blue)',
  compaction: 'var(--purple)',
  inject: 'var(--amber)',
  error: 'var(--red)',
  dsh: '#0ea5e9',
}

type FilterKey = 'all' | 'user' | 'thinking' | 'tool' | 'assistant' | 'event' | 'error' | 'dsh'

export function TrajectoryView({
  app,
  locale,
  sessionId,
  sessionKind,
  steps,
  highlightStep,
  nested = false,
  onLocateContext,
  onInspectDsh,
}: {
  app: App
  locale: Locale
  sessionId: string
  sessionKind: SessionKind
  steps: TrajectoryStep[]
  highlightStep?: number | null
  nested?: boolean
  onLocateContext?: (step: number) => void
  onInspectDsh?: (dshSessionId?: string) => void
}) {
  const [filter, setFilter] = useState<FilterKey>('all')
  const [turnFilter, setTurnFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())
  const [loadedFull, setLoadedFull] = useState<Record<string, StepContentResponse>>({})
  const [loadingIds, setLoadingIds] = useState<Set<string>>(() => new Set())
  const [rawIds, setRawIds] = useState<Set<string>>(() => new Set())
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [dshSubDetails, setDshSubDetails] = useState<Record<string, DshSessionDetail | null>>({})
  const [openDshSubIds, setOpenDshSubIds] = useState<Set<string>>(() => new Set())
  const [visibleLimit, setVisibleLimit] = useState(80)

  const baseTime = steps[0]?.time ?? 0
  const turns = useMemo(() => {
    const s = new Set<number>()
    for (const st of steps) s.add(st.turn)
    return [...s].sort((a, b) => a - b)
  }, [steps])

  const counts = useMemo(() => {
    const map: Record<FilterKey, number> = {
      all: steps.length,
      user: 0,
      thinking: 0,
      tool: 0,
      assistant: 0,
      event: 0,
      error: 0,
      dsh: 0,
    }
    for (const st of steps) {
      if (st.kind === 'compaction' || st.kind === 'inject') map.event++
      else if (st.kind in map) map[st.kind as FilterKey]++
    }
    return map
  }, [steps])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return steps.filter(st => {
      if (turnFilter !== 'all' && st.turn !== Number(turnFilter)) return false
      if (filter !== 'all') {
        if (filter === 'event') {
          if (st.kind !== 'compaction' && st.kind !== 'inject') return false
        } else if (st.kind !== filter) {
          return false
        }
      }
      if (q) {
        const hay = `${st.title} ${st.subtitle ?? ''} ${st.preview} ${st.argsPreview ?? ''} ${st.toolName ?? ''} ${st.dshTask ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [steps, filter, turnFilter, search])

  const loadFullStep = async (st: TrajectoryStep) => {
    const targetId = st.browserItemId
    if (!targetId || loadedFull[st.id] || loadingIds.has(st.id)) return
    setLoadingIds(prev => new Set(prev).add(st.id))
    try {
      const res = await app.callServerTool({
        name: 'agy_ctx_step_content',
        arguments: { sessionId, kind: sessionKind, itemId: targetId },
      })
      const sc = res.structuredContent as StepContentResponse | undefined
      if (sc && sc.content !== undefined) {
        setLoadedFull(prev => ({ ...prev, [st.id]: sc }))
      }
    } catch {
      // ignore
    } finally {
      setLoadingIds(prev => {
        const next = new Set(prev)
        next.delete(st.id)
        return next
      })
    }
  }

  const toggleExpand = (st: TrajectoryStep) => {
    const isOpen = expandedIds.has(st.id)
    setExpandedIds(prev => {
      const next = new Set(prev)
      if (isOpen) next.delete(st.id)
      else next.add(st.id)
      return next
    })
    if (!isOpen && st.hasMore && st.browserItemId) {
      void loadFullStep(st)
    }
  }

  const toggleDshSub = async (st: TrajectoryStep) => {
    if (!st.dshSessionId) return
    const sid = st.dshSessionId
    const isOpen = openDshSubIds.has(st.id)
    setOpenDshSubIds(prev => {
      const next = new Set(prev)
      if (isOpen) next.delete(st.id)
      else next.add(st.id)
      return next
    })
    if (!isOpen && dshSubDetails[sid] === undefined) {
      try {
        const res = await app.callServerTool({
          name: 'agy_ctx_dsh_session',
          arguments: { sessionId: sid },
        })
        const sc = res.structuredContent as { detail?: DshSessionDetail | null } | undefined
        setDshSubDetails(prev => ({ ...prev, [sid]: sc?.detail ?? null }))
      } catch {
        setDshSubDetails(prev => ({ ...prev, [sid]: null }))
      }
    }
  }

  const effectiveLimit = useMemo(() => {
    if (search.trim()) return filtered.length
    if (highlightStep !== null && highlightStep !== undefined) {
      const idx = filtered.findIndex(s => s.step === highlightStep)
      if (idx >= visibleLimit) return idx + 20
    }
    return visibleLimit
  }, [filtered, visibleLimit, search, highlightStep])

  const visibleSteps = useMemo(() => filtered.slice(0, effectiveLimit), [filtered, effectiveLimit])
  const remainingCount = filtered.length - visibleSteps.length

  const totalDur = steps.reduce((a, b) => a + (b.durationMs ?? 0), 0)

  return (
    <div className={nested ? '' : 'ac-card'}>
      {!nested && (
        <div className="ac-card-hdr">
          <span className="ac-card-title">
            {t(locale, 'traj.title')}
            <span className="ac-card-sub">
              {steps.length} steps · {turns.length} turns · {fmtDuration(totalDur)}
            </span>
          </span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <button
              className="ac-btn sm"
              onClick={() => setExpandedIds(new Set(filtered.map(s => s.id)))}
            >
              {t(locale, 'traj.expandAll')}
            </button>
            <button className="ac-btn sm" onClick={() => setExpandedIds(new Set())}>
              {t(locale, 'traj.collapseAll')}
            </button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <div className="ac-pills">
          {(['all', 'user', 'thinking', 'tool', 'assistant', 'dsh', 'event', 'error'] as const).map(k => {
            if (k !== 'all' && counts[k] === 0) return null
            return (
              <button
                key={k}
                className={`ac-pill ${filter === k ? 'on' : ''}`}
                onClick={() => setFilter(k)}
              >
                {t(locale, `traj.${k}`)} ({counts[k]})
              </button>
            )
          })}
        </div>

        {turns.length > 1 && (
          <select
            className="ac-select"
            value={turnFilter}
            onChange={e => setTurnFilter(e.target.value)}
            style={{ maxWidth: 130 }}
          >
            <option value="all">{t(locale, 'traj.allTurns')}</option>
            {turns.map(tn => (
              <option key={tn} value={String(tn)}>
                {t(locale, 'traj.turnN', { t: tn })}
              </option>
            ))}
          </select>
        )}

        <input
          className="ac-input"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t(locale, 'traj.search')}
          style={{ flex: '1 1 160px', minWidth: 140 }}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="ac-empty">{t(locale, 'traj.empty')}</div>
      ) : (
        <div className="ac-traj-list">
          {visibleSteps.map(st => {
            const expanded = expandedIds.has(st.id)
            const full = loadedFull[st.id]
            const isRaw = rawIds.has(st.id)
            const relSec = baseTime > 0 && st.time >= baseTime ? `+${((st.time - baseTime) / 1000).toFixed(1)}s` : ''
            const dotColor = KIND_COLOR[st.kind]
            const isHighlighted = highlightStep !== null && highlightStep !== undefined && st.step === highlightStep
            const dshOpen = openDshSubIds.has(st.id)
            const dshDetail = st.dshSessionId ? dshSubDetails[st.dshSessionId] : undefined

            return (
              <div key={st.id} className={`ac-traj-node ${isHighlighted ? 'highlight' : ''}`}>
                <span className="ac-traj-dot" style={{ background: dotColor }} />
                <div className="ac-row-top" onClick={() => toggleExpand(st)}>
                  <div className="ac-row-title">
                    <span className={`ac-chev ${expanded ? 'open' : ''}`} />
                    <span
                      className="ac-status-pill"
                      style={{
                        background: `color-mix(in srgb, ${dotColor} 15%, transparent)`,
                        color: dotColor,
                      }}
                    >
                      {t(locale, `traj.${st.kind === 'compaction' || st.kind === 'inject' ? 'event' : st.kind}`)}
                    </span>
                    <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{st.title}</strong>
                    {st.toolSource && <span className="ac-src-chip">{st.toolSource}</span>}
                    {st.toolStatus && (
                      <span className={`ac-status-pill ac-status-${st.toolStatus}`}>{st.toolStatus}</span>
                    )}
                    {st.dshModel && <span className="ac-src-chip">{st.dshModel}</span>}
                  </div>
                  <div className="ac-row-meta">
                    <span>T{st.turn}·#{st.step}</span>
                    {relSec && <span>{relSec}</span>}
                    {st.durationMs !== undefined && <span>{fmtDuration(st.durationMs)}</span>}
                    {st.tokens > 0 && <span>{fmtTokens(st.tokens)} tok</span>}
                  </div>
                </div>

                {st.subtitle && !expanded && (
                  <div style={{ fontSize: 11, color: 'var(--fg-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {st.subtitle}
                  </div>
                )}

                {!expanded && st.preview && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: 'var(--fg-1)',
                      overflow: 'hidden',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                    }}
                  >
                    {st.preview}
                  </div>
                )}

                {st.kind === 'dsh' && st.dshSessionId && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                    <button
                      className="ac-btn sm on"
                      onClick={e => {
                        e.stopPropagation()
                        void toggleDshSub(st)
                      }}
                    >
                      {dshOpen ? t(locale, 'traj.collapseDshSub') : t(locale, 'traj.expandDshSub')}
                      {st.dshSteps ? ` (${st.dshSteps} steps)` : ''}
                    </button>
                    {onInspectDsh && (
                      <button
                        className="ac-btn sm"
                        onClick={e => {
                          e.stopPropagation()
                          onInspectDsh(st.dshSessionId)
                        }}
                      >
                        {t(locale, 'browser.inspectDsh')}
                      </button>
                    )}
                  </div>
                )}

                {expanded && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span className="ac-card-sub">
                        {fmtTimeShort(st.time)}
                        {st.model ? ` · ${st.model}` : ''}
                        {st.actualInputTokens !== undefined ? ` · In ${fmtTokens(st.actualInputTokens)}` : ''}
                        {st.actualOutputTokens !== undefined ? ` · Out ${fmtTokens(st.actualOutputTokens)}` : ''}
                      </span>
                      <div style={{ display: 'flex', gap: 5 }}>
                        {onLocateContext && (
                          <button className="ac-btn sm" onClick={() => onLocateContext(st.step)}>
                            {t(locale, 'traj.locateContext')}
                          </button>
                        )}
                        <button
                          className="ac-btn sm"
                          onClick={() => {
                            const txt = full?.content ?? st.preview
                            void navigator.clipboard?.writeText(txt)
                            setCopiedId(st.id)
                            setTimeout(() => setCopiedId(null), 1500)
                          }}
                        >
                          {copiedId === st.id ? t(locale, 'traj.copied') : t(locale, 'traj.copy')}
                        </button>
                        <button
                          className="ac-btn sm"
                          onClick={() =>
                            setRawIds(prev => {
                              const next = new Set(prev)
                              if (next.has(st.id)) next.delete(st.id)
                              else next.add(st.id)
                              return next
                            })
                          }
                        >
                          {isRaw ? t(locale, 'browser.markdown') : t(locale, 'browser.raw')}
                        </button>
                      </div>
                    </div>

                    {loadingIds.has(st.id) ? (
                      <div className="ac-card-sub">Loading...</div>
                    ) : (
                      <>
                        {(full?.args || st.argsPreview) && (
                          <div>
                            <div className="ac-card-sub" style={{ fontWeight: 600, marginBottom: 3 }}>
                              {t(locale, 'traj.args')}
                            </div>
                            <pre className="ac-code">{full?.args || st.argsPreview}</pre>
                          </div>
                        )}
                        <div>
                          {(st.kind === 'tool' || st.kind === 'dsh') && (
                            <div className="ac-card-sub" style={{ fontWeight: 600, marginBottom: 3 }}>
                              {t(locale, 'traj.result')}
                            </div>
                          )}
                          <ContentViewer content={full?.content ?? st.preview} raw={isRaw} />
                        </div>
                      </>
                    )}
                  </div>
                )}

                {dshOpen && st.dshSessionId && (
                  <div className="ac-traj-nested">
                    {dshDetail === undefined ? (
                      <div className="ac-card-sub">Loading DSH internal trajectory...</div>
                    ) : dshDetail === null ? (
                      <div className="ac-card-sub">{t(locale, 'dsh.noLog')}</div>
                    ) : (
                      <TrajectoryView
                        app={app}
                        locale={locale}
                        sessionId={dshDetail.id}
                        sessionKind="dsh"
                        steps={dshDetail.trajectory}
                        nested
                      />
                    )}
                  </div>
                )}
              </div>
            )
          })}
          {remainingCount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 4 }}>
              <button className="ac-btn sm" onClick={() => setVisibleLimit(v => v + 80)}>
                {t(locale, 'common.loadMore', { n: remainingCount })}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
