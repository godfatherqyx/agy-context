import { useMemo, useState } from 'react'
import { fmtDuration, fmtTimeShort, fmtTokens } from '../../shared/categories.js'
import { t } from '../../shared/i18n.js'
import { formatCost } from '../../shared/pricing.js'
import type { CostCurrency, FleetNode, Locale, SessionSnapshot } from '../../shared/types.js'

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
  const { nodes, events } = snapshot.fleet

  const runningCount = nodes.filter(n => n.status === 'running').length
  const subCount = nodes.filter(n => n.kind === 'subagent').length
  const dshCount = nodes.filter(n => n.kind === 'dsh').length

  const filteredEvents = useMemo(() => {
    if (!selectedNodeId) return events
    return events.filter(e => e.nodeId === selectedNodeId || e.targetNodeId === selectedNodeId)
  }, [events, selectedNodeId])

  const renderNodeCard = (n: FleetNode) => {
    const selected = selectedNodeId === n.id
    const color = n.kind === 'root' ? '#4f46e5' : n.kind === 'dsh' ? '#14b8a6' : '#f59e0b'
    return (
      <div
        key={n.id}
        className={`ac-dsh-item ${selected ? 'selected' : ''}`}
        style={{ borderLeft: `3px solid ${color}` }}
        onClick={() => setSelectedNodeId(selected ? null : n.id)}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
          <strong>{n.label}</strong>
          <span className={`ac-status-pill ac-status-${n.status}`}>{n.status}</span>
        </div>
        <div className="ac-card-sub">
          {n.role || n.kind} {n.model ? `· ${n.model}` : ''}
        </div>
        <div className="ac-card-sub">
          {n.billedTokens !== undefined && `Tokens: ${fmtTokens(n.billedTokens)} `}
          {n.costUsd !== undefined && `· ${formatCost(n.costUsd, currency)} `}
          {n.steps !== undefined && `· ${n.steps} steps `}
          {n.durationMs !== undefined && `· ${fmtDuration(n.durationMs)}`}
        </div>
        {n.dshSessionId && (
          <div>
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
            <span className="ac-card-title">Agent Graph</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {nodes.map(renderNodeCard)}
          </div>
        </div>

        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'fleet.collabTitle')}</span>
          </div>
          {filteredEvents.length === 0 ? (
            <div className="ac-empty">No cross-agent delegations in this session</div>
          ) : (
            <div className="ac-scroll-list" style={{ maxHeight: 460 }}>
              {filteredEvents.map(ev => (
                <div key={ev.id} className="ac-event-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <strong>
                      {ev.nodeLabel} · <span className="ac-status-pill ac-status-idle">{ev.kind}</span>
                    </strong>
                    <span className="ac-card-sub">
                      {ev.step ? `#${ev.step} · ` : ''}
                      {fmtTimeShort(ev.time)}
                    </span>
                  </div>
                  <div className="ac-preview">{ev.summary}</div>
                  {ev.dshSessionId && (
                    <div>
                      <button
                        className="ac-btn sm"
                        onClick={() => onInspectDsh(ev.dshSessionId, ev.dshJobId)}
                      >
                        {t(locale, 'browser.inspectDsh')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
