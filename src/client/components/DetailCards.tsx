import type { App } from '@modelcontextprotocol/ext-apps'
import { useMemo, useState } from 'react'
import { CAT_COLOR, CATEGORIES, fmtDuration, fmtTimeShort, fmtTokens } from '../../shared/categories.js'
import { catLabel, eventKindLabel, t } from '../../shared/i18n.js'
import type {
  AssistantKind,
  BrowserItem,
  Category,
  CommandExecution,
  ContextEvent,
  EventKind,
  FileActivityEntry,
  Locale,
  SessionKind,
  StepContentResponse,
} from '../../shared/types.js'
import { ContentViewer } from './MarkdownBlock.js'
import { openWorkspaceFileInAntigravity } from './shared.js'

export function ContextBrowserCard({
  app,
  locale,
  sessionId,
  sessionKind,
  items,
  pinnedStep,
  onClearPin,
  onInspectDsh,
  onJumpTrajectory,
}: {
  app: App
  locale: Locale
  sessionId: string
  sessionKind: SessionKind
  items: BrowserItem[]
  pinnedStep: number | null
  onClearPin: () => void
  onInspectDsh?: (sessionId?: string, jobId?: string) => void
  onJumpTrajectory?: (step: number) => void
}) {
  const [search, setSearch] = useState('')
  const [assistantFilter, setAssistantFilter] = useState<'all' | AssistantKind>('all')
  const [openCats, setOpenCats] = useState<Set<Category>>(() => new Set(['user', 'assistant', 'tool']))
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())
  const [loadedFull, setLoadedFull] = useState<Record<string, StepContentResponse>>({})
  const [loadingIds, setLoadingIds] = useState<Set<string>>(() => new Set())
  const [rawIds, setRawIds] = useState<Set<string>>(() => new Set())
  const [catLimits, setCatLimits] = useState<Partial<Record<Category, number>>>({})

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter(it => {
      if (pinnedStep !== null && it.step > pinnedStep) return false
      if (it.cat === 'assistant' && assistantFilter !== 'all') {
        if (!it.assistantKinds?.includes(assistantFilter)) return false
      }
      if (q) {
        const hay = `${it.title} ${it.subtitle ?? ''} ${it.preview} ${it.toolName ?? ''} ${it.skillName ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [items, pinnedStep, assistantFilter, search])

  const grouped = useMemo(() => {
    const map = new Map<Category, BrowserItem[]>()
    for (const c of CATEGORIES) map.set(c.key, [])
    for (const it of filtered) {
      map.get(it.cat)?.push(it)
    }
    return map
  }, [filtered])

  const pinnedTurn = useMemo(() => {
    if (pinnedStep === null) return null
    return items.find(i => i.step === pinnedStep)?.turn ?? null
  }, [items, pinnedStep])

  const totalFilteredTokens = useMemo(
    () => filtered.reduce((a, b) => a + b.tokens, 0),
    [filtered],
  )

  const toggleCat = (c: Category) => {
    setOpenCats(prev => {
      const next = new Set(prev)
      if (next.has(c)) next.delete(c)
      else next.add(c)
      return next
    })
  }

  const toggleExpand = async (it: BrowserItem) => {
    const isOpen = expandedIds.has(it.id)
    setExpandedIds(prev => {
      const next = new Set(prev)
      if (isOpen) next.delete(it.id)
      else next.add(it.id)
      return next
    })
    if (!isOpen && it.hasMore && !loadedFull[it.id] && !loadingIds.has(it.id)) {
      setLoadingIds(prev => new Set(prev).add(it.id))
      try {
        const res = await app.callServerTool({
          name: 'agy_ctx_step_content',
          arguments: { sessionId, kind: sessionKind, itemId: it.id },
        })
        const sc = res.structuredContent as StepContentResponse | undefined
        if (sc && sc.content !== undefined) {
          setLoadedFull(prev => ({ ...prev, [it.id]: sc }))
        }
      } catch {
        // fallback to preview
      } finally {
        setLoadingIds(prev => {
          const next = new Set(prev)
          next.delete(it.id)
          return next
        })
      }
    }
  }

  return (
    <div className="ac-card">
      <div className="ac-card-hdr">
        <span className="ac-card-title">
          {t(locale, 'browser.title')}
          <span className="ac-card-sub">
            {pinnedStep !== null ? t(locale, 'browser.pinnedStep', { s: pinnedStep }) : t(locale, 'browser.allSteps')}
          </span>
          {pinnedStep !== null && (
            <button className="ac-btn sm" onClick={onClearPin}>
              {t(locale, 'browser.clearPin')}
            </button>
          )}
        </span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <div className="ac-pills">
            {(['all', 'thinking', 'tools', 'answer'] as const).map(k => (
              <button
                key={k}
                className={`ac-pill ${assistantFilter === k ? 'on' : ''}`}
                onClick={() => setAssistantFilter(k)}
              >
                {t(locale, k === 'all' ? 'browser.kindAll' : k === 'thinking' ? 'browser.kindThinking' : k === 'tools' ? 'browser.kindTools' : 'browser.kindAnswer')}
              </button>
            ))}
          </div>
          <input
            className="ac-input"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={t(locale, 'browser.search')}
            style={{ width: 175 }}
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="ac-empty">{t(locale, 'browser.empty')}</div>
      ) : (
        <div className="ac-browser-list">
          {CATEGORIES.map(cat => {
            const list = grouped.get(cat.key) ?? []
            if (list.length === 0) return null
            const isOpen = openCats.has(cat.key) || search.trim() !== ''
            const catTok = list.reduce((a, b) => a + b.tokens, 0)
            const catPct = totalFilteredTokens > 0 ? ((catTok / totalFilteredTokens) * 100).toFixed(1) : '0'
            const newTokInTurn = pinnedTurn !== null
              ? list.filter(x => x.turn === pinnedTurn).reduce((a, b) => a + b.tokens, 0)
              : 0

            return (
              <div key={cat.key} className="ac-cat-group">
                <button
                  className="ac-cat-hdr"
                  style={{ ['--cat-hue' as string]: CAT_COLOR[cat.key] }}
                  onClick={() => toggleCat(cat.key)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <span className={`ac-chev ${isOpen ? 'open' : ''}`} />
                    <span className="ac-dot" style={{ background: CAT_COLOR[cat.key] }} />
                    <span>{catLabel(locale, cat.key)}</span>
                    <span className="ac-card-sub">({list.length})</span>
                    {newTokInTurn > 0 && (
                      <span className="ac-delta-pill ac-delta-up">+{fmtTokens(newTokInTurn)}</span>
                    )}
                  </span>
                  <span className="ac-card-sub">
                    {fmtTokens(catTok)} tok · {catPct}%
                  </span>
                </button>
                {isOpen &&
                  (() => {
                    const limit = search.trim() ? list.length : (catLimits[cat.key] ?? 60)
                    const visibleList = list.slice(0, limit)
                    const remaining = list.length - visibleList.length
                    return (
                      <>
                        {visibleList.map(it => {
                    const expanded = expandedIds.has(it.id)
                    const full = loadedFull[it.id]
                    const isRaw = rawIds.has(it.id)
                    return (
                      <div key={it.id} className="ac-row-item">
                        <div className="ac-row-top" onClick={() => void toggleExpand(it)}>
                          <div className="ac-row-title">
                            <span className={`ac-chev ${expanded ? 'open' : ''}`} />
                            <span>{it.title}</span>
                            {it.toolSource && <span className="ac-src-chip">{it.toolSource}</span>}
                            {it.subtitle && (
                              <span style={{ color: 'var(--fg-2)', fontSize: 11, fontWeight: 400 }}>{it.subtitle}</span>
                            )}
                            {it.toolStatus && (
                              <span className={`ac-status-pill ac-status-${it.toolStatus}`}>{it.toolStatus}</span>
                            )}
                            {it.dshSessionId && onInspectDsh && (
                              <button
                                className="ac-btn sm on"
                                onClick={e => {
                                  e.stopPropagation()
                                  onInspectDsh(it.dshSessionId, it.dshJobId)
                                }}
                              >
                                {t(locale, 'browser.inspectDsh')}
                              </button>
                            )}
                          </div>
                          <div className="ac-row-meta">
                            <span>#{it.step}</span>
                            <span>{fmtTokens(it.tokens)}</span>
                          </div>
                        </div>
                        {expanded && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4, paddingLeft: 14 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span className="ac-card-sub">{fmtTimeShort(it.time)}</span>
                              <div style={{ display: 'flex', gap: 5 }}>
                                {onJumpTrajectory && (
                                  <button className="ac-btn sm" onClick={() => onJumpTrajectory(it.step)}>
                                    {t(locale, 'tab.trajectory')}
                                  </button>
                                )}
                                <button
                                  className="ac-btn sm"
                                  onClick={() =>
                                    setRawIds(prev => {
                                      const next = new Set(prev)
                                      if (next.has(it.id)) next.delete(it.id)
                                      else next.add(it.id)
                                      return next
                                    })
                                  }
                                >
                                  {isRaw ? t(locale, 'browser.markdown') : t(locale, 'browser.raw')}
                                </button>
                              </div>
                            </div>
                            {loadingIds.has(it.id) ? (
                              <div className="ac-card-sub">Loading...</div>
                            ) : (
                              <>
                                {full?.args && <pre className="ac-code">Args: {full.args}</pre>}
                                <ContentViewer content={full?.content ?? it.preview} raw={isRaw} />
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                        {remaining > 0 && (
                          <div style={{ padding: '6px 10px', borderTop: 'var(--line-fine)', display: 'flex', justifyContent: 'center' }}>
                            <button
                              className="ac-btn sm"
                              onClick={() => setCatLimits(prev => ({ ...prev, [cat.key]: limit + 80 }))}
                            >
                              {t(locale, 'common.loadMore', { n: remaining })}
                            </button>
                          </div>
                        )}
                      </>
                    )
                  })()}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function EventsCard({
  locale,
  events,
  onJumpTrajectory,
}: {
  locale: Locale
  events: ContextEvent[]
  onJumpTrajectory?: (step: number) => void
}) {
  const [filter, setFilter] = useState<'all' | EventKind>('all')
  const kinds: Array<'all' | EventKind> = ['all', 'inject', 'compaction', 'skill', 'model', 'error', 'agent', 'dsh']
  const visible = useMemo(() => (filter === 'all' ? events : events.filter(e => e.kind === filter)), [events, filter])

  return (
    <div className="ac-card">
      <div className="ac-card-hdr">
        <span className="ac-card-title">{t(locale, 'events.title')}</span>
        <div className="ac-pills">
          {kinds.map(k => {
            const count = k === 'all' ? events.length : events.filter(e => e.kind === k).length
            if (k !== 'all' && count === 0) return null
            return (
              <button key={k} className={`ac-pill ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>
                {eventKindLabel(locale, k as EventKind)} ({count})
              </button>
            )
          })}
        </div>
      </div>
      {visible.length === 0 ? (
        <div className="ac-empty">{t(locale, 'events.empty')}</div>
      ) : (
        <div className="ac-scroll-list">
          {visible.map(ev => (
            <div key={ev.id} className="ac-event-row">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <span className="ac-status-pill ac-status-idle">{eventKindLabel(locale, ev.kind)}</span>
                  <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</strong>
                </div>
                <span className="ac-card-sub" style={{ flex: 'none' }}>
                  {onJumpTrajectory ? (
                    <button className="ac-link-btn" onClick={() => onJumpTrajectory(ev.step)}>
                      #{ev.step}
                    </button>
                  ) : (
                    `#${ev.step}`
                  )}{' '}
                  · {fmtTimeShort(ev.time)}
                  {ev.tokenDelta !== undefined && (
                    <span className={ev.tokenDelta >= 0 ? 'ac-delta-up' : 'ac-delta-down'} style={{ marginLeft: 5, padding: '0 4px', borderRadius: 4 }}>
                      {ev.tokenDelta >= 0 ? '+' : ''}
                      {fmtTokens(ev.tokenDelta)}
                    </span>
                  )}
                </span>
              </div>
              {ev.detail && <div className="ac-preview">{ev.detail}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function FileActivityCard({
  app,
  locale,
  files,
}: {
  app: App
  locale: Locale
  files: FileActivityEntry[]
}) {
  const [kind, setKind] = useState<'all' | 'read' | 'write' | 'search' | 'image'>('all')
  const [query, setQuery] = useState('')
  const [openPath, setOpenPath] = useState<string | null>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return files.filter(f => {
      if (kind === 'read' && f.reads === 0) return false
      if (kind === 'write' && f.writes === 0) return false
      if (kind === 'search' && f.searches === 0) return false
      if (kind === 'image' && f.images === 0) return false
      if (q && !f.path.toLowerCase().includes(q)) return false
      return true
    })
  }, [files, kind, query])

  return (
    <div className="ac-card">
      <div className="ac-card-hdr">
        <span className="ac-card-title">{t(locale, 'files.title')} ({files.length})</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <div className="ac-pills">
            {(['all', 'read', 'write', 'search', 'image'] as const).map(k => (
              <button key={k} className={`ac-pill ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>
                {t(locale, `files.${k}`)}
              </button>
            ))}
          </div>
          <input
            className="ac-input"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t(locale, 'files.filter')}
            style={{ width: 150 }}
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="ac-empty">{t(locale, 'files.empty')}</div>
      ) : (
        <div className="ac-scroll-list">
          {filtered.map(f => {
            const open = openPath === f.path
            return (
              <div key={f.path} className="ac-file-row">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <button
                      className="ac-btn sm"
                      onClick={() => setOpenPath(open ? null : f.path)}
                      style={{ padding: '0 5px' }}
                    >
                      <span className={`ac-chev ${open ? 'open' : ''}`} />
                    </button>
                    <button
                      className="ac-link-btn"
                      title={f.path}
                      onClick={() => void openWorkspaceFileInAntigravity(app, f.path)}
                    >
                      {f.name}
                    </button>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
                    {f.reads > 0 && (
                      <span className="ac-status-pill" style={{ background: 'color-mix(in srgb, var(--blue) 14%, transparent)', color: 'var(--blue)' }}>
                        R {f.reads}
                      </span>
                    )}
                    {f.writes > 0 && (
                      <span className="ac-status-pill" style={{ background: 'color-mix(in srgb, var(--green) 14%, transparent)', color: 'var(--green)' }}>
                        W {f.writes}
                      </span>
                    )}
                    {f.searches > 0 && (
                      <span className="ac-status-pill" style={{ background: 'color-mix(in srgb, var(--amber) 14%, transparent)', color: 'var(--amber)' }}>
                        S {f.searches}
                      </span>
                    )}
                    {(f.addedLines > 0 || f.removedLines > 0) && (
                      <span className="ac-card-sub">
                        <span style={{ color: 'var(--green)' }}>+{f.addedLines}</span>/
                        <span style={{ color: 'var(--red)' }}>-{f.removedLines}</span>
                      </span>
                    )}
                  </div>
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--fg-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {f.path}
                </div>
                {open && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingLeft: 14, borderLeft: '2px solid var(--bd-0)', marginLeft: 8 }}>
                    {f.ops.map((op, i) => (
                      <div key={i} className="ac-card-sub">
                        #{op.step} · {op.kind} · {op.tool} · {fmtTimeShort(op.time)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function CommandExecutionsCard({
  locale,
  commands,
  programTally,
}: {
  locale: Locale
  commands: CommandExecution[]
  programTally: Record<string, number>
}) {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'error'>('all')
  const [openCmdId, setOpenCmdId] = useState<string | null>(null)

  const topProgs = useMemo(
    () => Object.entries(programTally).sort((a, b) => b[1] - a[1]).slice(0, 12),
    [programTally],
  )
  const maxProgCount = topProgs[0]?.[1] ?? 1
  const failedCount = useMemo(() => commands.filter(c => c.status === 'error').length, [commands])
  const slowCount = useMemo(() => commands.filter(c => c.durationMs >= 3000).length, [commands])
  const totalDur = useMemo(() => commands.reduce((a, b) => a + b.durationMs, 0), [commands])
  const slowest = useMemo(() => {
    let best: CommandExecution | null = null
    for (const c of commands) {
      if (!best || c.durationMs > best.durationMs) best = c
    }
    return best
  }, [commands])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return commands.filter(c => {
      if (statusFilter === 'error' && c.status !== 'error') return false
      if (
        q &&
        !c.command.toLowerCase().includes(q) &&
        !(c.description ?? '').toLowerCase().includes(q) &&
        !c.programs.some(p => p.toLowerCase().includes(q))
      ) {
        return false
      }
      return true
    })
  }, [commands, query, statusFilter])

  return (
    <div className="ac-card">
      <div className="ac-card-hdr">
        <span className="ac-card-title">{t(locale, 'cmds.title')} ({commands.length})</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <div className="ac-pills">
            <button className={`ac-pill ${statusFilter === 'all' ? 'on' : ''}`} onClick={() => setStatusFilter('all')}>
              {t(locale, 'events.all')}
            </button>
            <button className={`ac-pill ${statusFilter === 'error' ? 'on' : ''}`} onClick={() => setStatusFilter('error')}>
              {t(locale, 'cmds.failed')} ({failedCount})
            </button>
          </div>
          <input
            className="ac-input"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t(locale, 'cmds.filter')}
            style={{ width: 170 }}
          />
        </div>
      </div>

      {commands.length === 0 ? (
        <div className="ac-empty">{t(locale, 'cmds.empty')}</div>
      ) : (
        <div className="ac-cmd-layout">
          <div className="ac-cmd-rail">
            <div className="ac-grid-2" style={{ gap: 6 }}>
              <div className="ac-stat">
                <span className="ac-stat-lbl">{t(locale, 'cmds.total')}</span>
                <span className="ac-stat-val">{commands.length}</span>
              </div>
              <div className="ac-stat">
                <span className="ac-stat-lbl">{t(locale, 'cmds.failed')}</span>
                <span className="ac-stat-val" style={{ color: failedCount > 0 ? 'var(--red)' : undefined }}>
                  {failedCount}
                </span>
              </div>
              <div className="ac-stat">
                <span className="ac-stat-lbl">{t(locale, 'cmds.slow')}</span>
                <span className="ac-stat-val">{slowCount}</span>
              </div>
              <div className="ac-stat">
                <span className="ac-stat-lbl">{t(locale, 'timing.total')}</span>
                <span className="ac-stat-val">{fmtDuration(totalDur)}</span>
              </div>
            </div>

            {slowest && slowest.durationMs > 0 && (
              <div>
                <div className="ac-ledger-sec-head">
                  <span>{t(locale, 'cmds.notable')}</span>
                </div>
                <button
                  className="ac-tally-row"
                  onClick={() => setQuery(slowest.programs[0] ?? '')}
                >
                  <span style={{ color: 'var(--amber)', fontWeight: 600 }}>{t(locale, 'cmds.slowest')}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                    {slowest.command}
                  </span>
                  <span className="ac-card-sub">{fmtDuration(slowest.durationMs)}</span>
                </button>
              </div>
            )}

            {topProgs.length > 0 && (
              <div>
                <div className="ac-ledger-sec-head">
                  <span>{t(locale, 'cmds.programs')}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 190, overflowY: 'auto' }}>
                  {topProgs.map(([prog, count]) => (
                    <button
                      key={prog}
                      className={`ac-tally-row ${query === prog ? 'on' : ''}`}
                      onClick={() => setQuery(query === prog ? '' : prog)}
                    >
                      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>{prog}</span>
                      <span className="ac-card-sub">{count}</span>
                      <span
                        className="ac-tally-bar"
                        style={{ width: `${Math.max(8, (count / maxProgCount) * 88)}%`, background: 'var(--accent)' }}
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="ac-scroll-list" style={{ maxHeight: 360 }}>
            {filtered.map(cmd => {
              const isOpen = openCmdId === cmd.id
              return (
                <div key={cmd.id} className="ac-cmd-row">
                  <div
                    className="ac-row-top"
                    onClick={() => setOpenCmdId(isOpen ? null : cmd.id)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span className={`ac-chev ${isOpen ? 'open' : ''}`} />
                      <span className={`ac-status-pill ac-status-${cmd.status}`}>
                        {cmd.exitCode !== null ? `exit ${cmd.exitCode}` : cmd.status}
                      </span>
                      <code style={{ fontFamily: 'var(--font-mono)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {cmd.command}
                      </code>
                    </div>
                    <span className="ac-card-sub" style={{ flex: 'none' }}>
                      #{cmd.step} · {fmtDuration(cmd.durationMs)}
                    </span>
                  </div>
                  {cmd.description && <div className="ac-cmd-desc">{cmd.description}</div>}
                  {isOpen && (
                    <div style={{ paddingLeft: 14, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <pre className="ac-code">{cmd.command}</pre>
                      {cmd.preview && <pre className="ac-code">{cmd.preview}</pre>}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
