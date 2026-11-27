import { useMemo, useState } from 'react'
import { fmtDuration, fmtTimeShort, fmtTokens } from '../../shared/categories.js'
import { t } from '../../shared/i18n.js'
import { formatCost } from '../../shared/pricing.js'
import type { CostCurrency, FleetNode, Locale, SessionSnapshot } from '../../shared/types.js'
import { ContentViewer } from './MarkdownBlock.js'

const HUE_OF: Record<FleetNode['kind'], string> = {
  root: '#4f46e5',
  subagent: '#f59e0b',
  dsh: '#14b8a6',
}

function initialsOf(label: string, kind?: FleetNode['kind']): string {
  if (kind === 'dsh') return 'DSH'
  if (kind === 'subagent') return 'SUB'
  if (kind === 'root') return 'AGY'
  return label.slice(0, 3).toUpperCase()
}

export function FleetView({
  locale,
  currency,
  snapshot,
  onInspectDsh,
}: {
  locale: Locale
  currency: CostCurrency
  snapshot: SessionSnapshot
  onInspectDsh: (sessionId?: string, jobId?: string) => void
}) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [expandedEventIds, setExpandedEventIds] = useState<Set<string>>(() => new Set())
  const { nodes, events } = snapshot.fleet

  const runningCount = nodes.filter(n => n.status === 'running').length
  const subCount = nodes.filter(n => n.kind === 'subagent').length
  const dshCount = nodes.filter(n => n.kind === 'dsh').length

  const filteredEvents = useMemo(() => {
    if (!selectedNodeId) return events
    return events.filter(e => e.nodeId === selectedNodeId || e.targetNodeId === selectedNodeId)
  }, [events, selectedNodeId])

  const rootNode = nodes.find(n => n.kind === 'root') ?? nodes[0]
  const childNodes = nodes.filter(n => n !== rootNode)

  const renderNodeCard = (n: FleetNode) => {
    const selected = selectedNodeId === n.id
    const hue = HUE_OF[n.kind]
    const occPct = n.contextTokens && n.contextWindow ? Math.min(100, (n.contextTokens / n.contextWindow) * 100) : 0

    return (
      <div
        key={n.id}
        className={`ac-agent-card ${selected ? 'selected' : ''}`}
        style={{ ['--member-hue' as string]: hue }}
        onClick={() => setSelectedNodeId(selected ? null : n.id)}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
          <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.label}</strong>
          <span className={`ac-status-pill ac-status-${n.status}`}>{n.status}</span>
        </div>
        <div className="ac-card-sub">
          {n.role || n.kind} {n.model ? `· ${n.model}` : ''}
        </div>
        {occPct > 0 && (
          <div style={{ height: 4, borderRadius: 3, background: 'var(--bd-0)', overflow: 'hidden' }}>
            <div style={{ width: `${occPct}%`, height: '100%', background: hue }} />
          </div>
        )}
        <div className="ac-card-sub">
          {n.billedTokens !== undefined && `${fmtTokens(n.billedTokens)} tok `}
          {n.costUsd !== undefined && `· ${formatCost(n.costUsd, currency)} `}
          {n.steps !== undefined && `· ${n.steps} steps `}
          {n.durationMs !== undefined && `· ${fmtDuration(n.durationMs)}`}
        </div>
        {n.dshSessionId && (
          <div style={{ marginTop: 2 }}>
            <button
              className="ac-btn sm on"
              onClick={e => {
                e.stopPropagation()
                onInspectDsh(n.dshSessionId, n.dshJobId)
              }}
            >
              {t(locale, 'browser.inspectDsh')}
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ac-card">
        <div className="ac-card-hdr">
          <span className="ac-card-title">{t(locale, 'fleet.title')}</span>
          {selectedNodeId && (
            <button className="ac-btn sm" onClick={() => setSelectedNodeId(null)}>
              {t(locale, 'fleet.allNodes')}
            </button>
          )}
        </div>
        <div className="ac-kpi-grid">
          <div className="ac-stat">
            <span className="ac-stat-lbl">{t(locale, 'fleet.totalAgents')}</span>
            <span className="ac-stat-val">{nodes.length}</span>
          </div>
          <div className="ac-stat">
            <span className="ac-stat-lbl">{t(locale, 'fleet.running')}</span>
            <span className="ac-stat-val">{runningCount}</span>
          </div>
          <div className="ac-stat">
            <span className="ac-stat-lbl">{t(locale, 'fleet.subagents')}</span>
            <span className="ac-stat-val">{subCount}</span>
          </div>
          <div className="ac-stat">
            <span className="ac-stat-lbl">{t(locale, 'fleet.dshWorkers')}</span>
            <span className="ac-stat-val">{dshCount}</span>
          </div>
        </div>
      </div>

      <div className="ac-grid-2">
        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">Agent Network</span>
            <span className="ac-card-sub">{nodes.length} members</span>
          </div>

          {rootNode && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {renderNodeCard(rootNode)}
              {childNodes.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: '28px minmax(0, 1fr)', gap: 4, alignItems: 'stretch' }}>
                  <svg
                    width="28"
                    height="100%"
                    viewBox={`0 0 28 ${childNodes.length * 100}`}
                    preserveAspectRatio="none"
                    style={{ height: '100%', display: 'block' }}
                  >
                    {childNodes.map((cn, idx) => {
                      const yEnd = (idx + 0.5) * 100
                      const color = HUE_OF[cn.kind]
                      return (
                        <g key={cn.id}>
                          <path
                            d={`M 6 0 C 6 ${yEnd * 0.55}, 14 ${yEnd}, 28 ${yEnd}`}
                            fill="none"
                            stroke={color}
                            strokeWidth="2"
                            vectorEffect="non-scaling-stroke"
                            strokeDasharray={cn.status === 'running' ? '4 3' : undefined}
                          />
                        </g>
                      )
                    })}
                  </svg>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {childNodes.map(cn => (
                      <div key={cn.id} style={{ position: 'relative' }}>
                        <span
                          style={{
                            position: 'absolute',
                            left: -7,
                            top: '50%',
                            transform: 'translateY(-50%)',
                            width: 7,
                            height: 7,
                            borderRadius: '50%',
                            background: HUE_OF[cn.kind],
                            boxShadow: '0 0 0 2px var(--bg-card)',
                            zIndex: 2,
                          }}
                        />
                        {renderNodeCard(cn)}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'fleet.collabTitle')}</span>
            <span className="ac-card-sub">{filteredEvents.length} records</span>
          </div>
          {filteredEvents.length === 0 ? (
            <div className="ac-empty">No cross-agent delegations in this session</div>
          ) : (
            <div className="ac-scroll-list" style={{ maxHeight: 500 }}>
              {filteredEvents.map(ev => {
                const open = expandedEventIds.has(ev.id)
                const isDsh = Boolean(ev.dshSessionId) || ev.nodeLabel.toLowerCase().includes('dsh')
                const chA = ev.nodeId === 'root' ? '#4f46e5' : isDsh ? '#14b8a6' : '#f59e0b'
                const chB = ev.targetNodeId ? (isDsh ? '#14b8a6' : '#f59e0b') : '#4f46e5'
                const fromKind = ev.nodeId === 'root' ? 'root' : isDsh ? 'dsh' : 'subagent'

                return (
                  <div
                    key={ev.id}
                    className="ac-comms-card"
                    style={{ ['--ch-a' as string]: chA, ['--ch-b' as string]: chB }}
                  >
                    <div
                      className="ac-row-top"
                      onClick={() =>
                        setExpandedEventIds(prev => {
                          const next = new Set(prev)
                          if (next.has(ev.id)) next.delete(ev.id)
                          else next.add(ev.id)
                          return next
                        })
                      }
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <span
                          className="ac-avatar"
                          style={{
                            background: `color-mix(in srgb, ${chA} 16%, transparent)`,
                            border: `1px solid color-mix(in srgb, ${chA} 45%, transparent)`,
                            color: chA,
                          }}
                        >
                          {initialsOf(ev.nodeLabel, fromKind)}
                        </span>
                        <strong style={{ fontSize: 11.5 }}>{ev.nodeLabel}</strong>
                        <span className="ac-status-pill ac-status-idle">{ev.kind}</span>
                      </div>
                      <span className="ac-card-sub">
                        {ev.step ? `#${ev.step} · ` : ''}
                        {fmtTimeShort(ev.time)}
                      </span>
                    </div>

                    <div className="ac-preview">{ev.summary}</div>

                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      {ev.dshSessionId && (
                        <button
                          className="ac-btn sm on"
                          onClick={() => onInspectDsh(ev.dshSessionId, ev.dshJobId)}
                        >
                          {t(locale, 'browser.inspectDsh')}
                        </button>
                      )}
                    </div>

                    {open && ev.detail && (
                      <div style={{ borderTop: 'var(--line-dashed)', paddingTop: 5, marginTop: 2 }}>
                        <ContentViewer content={ev.detail} raw={false} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
