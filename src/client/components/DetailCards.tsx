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
}: {
  app: App
  locale: Locale
  sessionId: string
  sessionKind: SessionKind
  items: BrowserItem[]
  pinnedStep: number | null
  onClearPin: () => void
  onInspectDsh?: (sessionId?: string, jobId?: string) => void
}) {
  const [search, setSearch] = useState('')
  const [assistantFilter, setAssistantFilter] = useState<'all' | AssistantKind>('all')
  const [openCats, setOpenCats] = useState<Set<Category>>(() => new Set(['user', 'assistant', 'tool']))
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())
  const [loadedFull, setLoadedFull] = useState<Record<string, StepContentResponse>>({})
  const [loadingIds, setLoadingIds] = useState<Set<string>>(() => new Set())
  const [rawIds, setRawIds] = useState<Set<string>>(() => new Set())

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
            style={{ width: 170 }}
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
            return (
              <div key={cat.key} className="ac-cat-group">
                <button className="ac-cat-hdr" onClick={() => toggleCat(cat.key)}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="ac-dot" style={{ background: CAT_COLOR[cat.key] }} />
                    <span>{catLabel(locale, cat.key)}</span>
                    <span className="ac-card-sub">({list.length})</span>
                  </span>
                  <span className="ac-card-sub">{fmtTokens(catTok)} tok {isOpen ? '▾' : '▸'}</span>
                </button>
                {isOpen &&
                  list.map(it => {
                    const expanded = expandedIds.has(it.id)
                    const full = loadedFull[it.id]
                    const isRaw = rawIds.has(it.id)
                    return (
                      <div key={it.id} className="ac-row-item">
                        <div className="ac-row-top" onClick={() => void toggleExpand(it)}>
                          <div className="ac-row-title">
                            <span>{expanded ? '▾' : '▸'}</span>
                            <span>{it.title}</span>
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
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span className="ac-card-sub">{fmtTimeShort(it.time)}</span>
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
                            {loadingIds.has(it.id) ? (
                              <div className="ac-card-sub">Loading...</div>
                            ) : (
                              <>
                                {full?.args && (
                                  <pre className="ac-code">Args: {full.args}</pre>
                                )}
                                <pre className={isRaw ? 'ac-code' : 'ac-preview'}>
                                  {full?.content ?? it.preview}
                                </pre>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function EventsCard({ locale, events }: { locale: Locale; events: ContextEvent[] }) {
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
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                <strong>{ev.title}</strong>
                <span className="ac-card-sub">
                  #{ev.step} · {fmtTimeShort(ev.time)}
                  {ev.tokenDelta !== undefined && ` · ${ev.tokenDelta >= 0 ? '+' : ''}${fmtTokens(ev.tokenDelta)}`}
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
        <span className="ac-card-title">{t(locale, 'files.title')}</span>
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
                    <button className="ac-btn sm" onClick={() => setOpenPath(open ? null : f.path)}>
                      {open ? '▾' : '▸'}
                    </button>
                    <button
                      className="ac-link-btn"
                      title={f.path}
                      onClick={() => void openWorkspaceFileInAntigravity(app, f.path)}
                    >
                      {f.name}
                    </button>
                  </div>
                  <span className="ac-card-sub">
                    {f.reads > 0 && `R:${f.reads} `}
                    {f.writes > 0 && `W:${f.writes} `}
                    {f.searches > 0 && `S:${f.searches} `}
                    {(f.addedLines > 0 || f.removedLines > 0) && `+${f.addedLines}/-${f.removedLines}`}
                  </span>
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--fg-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {f.path}
                </div>
                {open && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingLeft: 10 }}>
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
  const topProgs = useMemo(
    () => Object.entries(programTally).sort((a, b) => b[1] - a[1]).slice(0, 10),
    [programTally],
  )
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return commands
    return commands.filter(c => c.command.toLowerCase().includes(q) || c.programs.some(p => p.toLowerCase().includes(q)))
  }, [commands, query])

  return (
    <div className="ac-card">
      <div className="ac-card-hdr">
        <span className="ac-card-title">{t(locale, 'cmds.title')} ({commands.length})</span>
        <input
          className="ac-input"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={t(locale, 'cmds.filter')}
          style={{ width: 170 }}
        />
      </div>
      {topProgs.length > 0 && (
        <div className="ac-legend">
          {topProgs.map(([prog, count]) => (
            <button
              key={prog}
              className={`ac-btn sm ${query === prog ? 'on' : ''}`}
              onClick={() => setQuery(query === prog ? '' : prog)}
            >
              {prog} ({count})
            </button>
          ))}
        </div>
      )}
      {filtered.length === 0 ? (
        <div className="ac-empty">{t(locale, 'cmds.empty')}</div>
      ) : (
        <div className="ac-scroll-list">
          {filtered.map(cmd => (
            <div key={cmd.id} className="ac-cmd-row">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span className={`ac-status-pill ac-status-${cmd.status}`}>
                  {cmd.exitCode !== null ? `exit ${cmd.exitCode}` : cmd.status}
                </span>
                <span className="ac-card-sub">
                  #{cmd.step} · {fmtDuration(cmd.durationMs)} · {fmtTimeShort(cmd.time)}
                </span>
              </div>
              <code style={{ fontFamily: 'var(--font-mono)', fontSize: 11, wordBreak: 'break-all' }}>{cmd.command}</code>
              {cmd.preview && <div className="ac-preview">{cmd.preview}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
