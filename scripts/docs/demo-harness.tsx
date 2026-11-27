import type { App } from '@modelcontextprotocol/ext-apps'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CommandExecutionsCard, ContextBrowserCard, EventsCard, FileActivityCard } from '../../src/client/components/DetailCards.js'
import { DshMcpView } from '../../src/client/components/DshMcpView.js'
import { FleetView } from '../../src/client/components/FleetView.js'
import { InsightsView } from '../../src/client/components/InsightsView.js'
import { SettingsModal } from '../../src/client/components/SettingsModal.js'
import { TimelineCard } from '../../src/client/components/TimelineCard.js'
import { TrajectoryView } from '../../src/client/components/TrajectoryView.js'
import { StackedCompositionBar, TimingDonutCard, TokenDonutCard } from '../../src/client/components/shared.js'
import { fmtPct, fmtTokens } from '../../src/shared/categories.js'
import { t } from '../../src/shared/i18n.js'
import { formatCost } from '../../src/shared/pricing.js'
import type { Locale, UserPreferences } from '../../src/shared/types.js'
import {
  DEMO_DSH_DETAIL,
  DEMO_DSH_LIST,
  DEMO_OVERVIEW,
  DEMO_SNAPSHOT,
  DEMO_STEP_CONTENTS,
} from './mockData.js'

declare global {
  interface Window {
    __SHOT_READY__?: boolean
  }
}

const mockApp = {
  async callServerTool({ name, arguments: args }: { name: string; arguments?: Record<string, unknown> }) {
    if (name === 'agy_ctx_step_content') {
      const itemId = String(args?.itemId ?? '')
      const found = DEMO_STEP_CONTENTS[itemId]
      return { structuredContent: found ?? null }
    }
    if (name === 'agy_ctx_dsh_session') {
      if (args?.listOnly) {
        return { structuredContent: { sessions: DEMO_DSH_LIST } }
      }
      return { structuredContent: { detail: DEMO_DSH_DETAIL } }
    }
    return { structuredContent: {} }
  },
  async request() {
    return { isError: false }
  },
} as unknown as App

function DemoShell({
  activeTab,
  locale,
  children,
}: {
  activeTab: 'insights' | 'context' | 'trajectory' | 'dsh' | 'fleet'
  locale: Locale
  children: React.ReactNode
}) {
  return (
    <div className="ac-shell" style={{ minHeight: 'auto' }}>
      <header className="ac-header" style={{ position: 'relative' }}>
        <div className="ac-brand">
          <span className="ac-brand-dot" />
          <span>{t(locale, 'app.title')}</span>
        </div>
        <nav className="ac-tabs">
          <button className={`ac-tab ${activeTab === 'insights' ? 'active' : ''}`}>{t(locale, 'tab.insights')}</button>
          <button className={`ac-tab ${activeTab === 'context' ? 'active' : ''}`}>{t(locale, 'tab.context')}</button>
          <button className={`ac-tab ${activeTab === 'trajectory' ? 'active' : ''}`}>
            {t(locale, 'tab.trajectory')}
            <span className="ac-badge">{DEMO_SNAPSHOT.trajectory.length}</span>
          </button>
          <button className={`ac-tab ${activeTab === 'dsh' ? 'active' : ''}`}>
            {t(locale, 'tab.dsh')}
            <span className="ac-badge">{DEMO_SNAPSHOT.dshCallCount}</span>
          </button>
          <button className={`ac-tab ${activeTab === 'fleet' ? 'active' : ''}`}>
            {t(locale, 'tab.fleet')}
            <span className="ac-badge">{DEMO_SNAPSHOT.fleet.nodes.length}</span>
          </button>
        </nav>
        <div className="ac-hdr-right">
          <select className="ac-select" value="antigravity:conv-demo-01" onChange={() => {}}>
            <option value="antigravity:conv-demo-01">[AGY] {DEMO_SNAPSHOT.title}</option>
          </select>
          <button className="ac-btn">{t(locale, 'hdr.refresh')}</button>
          <button className="ac-btn on">{t(locale, 'hdr.live')}</button>
          <button className="ac-btn">{locale === 'zh' ? 'EN' : '中文'}</button>
          <button className="ac-btn">{t(locale, 'hdr.settings')}</button>
        </div>
      </header>
      <main className="ac-main">{children}</main>
    </div>
  )
}

function StatsGrid3({ locale }: { locale: Locale }) {
  const topTools = Object.entries(DEMO_SNAPSHOT.toolTally).sort((a, b) => b[1] - a[1]).slice(0, 6)
  const topProgs = Object.entries(DEMO_SNAPSHOT.programTally).sort((a, b) => b[1] - a[1]).slice(0, 5)
  return (
    <div className="ac-grid-3">
      <div className="ac-card">
        <div className="ac-card-hdr">
          <span className="ac-card-title">{t(locale, 'stats.title')}</span>
          <span className="ac-card-sub">{DEMO_SNAPSHOT.model}</span>
        </div>
        <div className="ac-core-kpis">
          <div className="ac-kv steps"><b>{DEMO_SNAPSHOT.steps}</b><span>{t(locale, 'stats.steps')}</span></div>
          <div className="ac-kv turns"><b>{DEMO_SNAPSHOT.turns}</b><span>{t(locale, 'stats.turns')}</span></div>
          <div className="ac-kv answers"><b>{DEMO_SNAPSHOT.answers}</b><span>{t(locale, 'stats.answers')}</span></div>
          <div className="ac-kv dsh"><b>{DEMO_SNAPSHOT.dshCallCount}</b><span>DSH MCP</span></div>
          <div className="ac-kv ac-kv-wide">
            <b>{formatCost(DEMO_SNAPSHOT.costUsd, 'cny')}</b>
            <span>{t(locale, 'stats.cost')} · {fmtPct(DEMO_SNAPSHOT.tokens.cacheHitRate)}</span>
          </div>
        </div>
        <div className="ac-ledger">
          <div>
            <div className="ac-ledger-sec-head">
              <span>{t(locale, 'stats.toolCalls')}</span>
              <span>{DEMO_SNAPSHOT.toolCalls}</span>
            </div>
            <div className="ac-ledger-chips">
              {topTools.map(([name, count]) => (
                <span key={name} className="ac-ledger-chip"><span>{name}</span><b>{count}</b></span>
              ))}
            </div>
          </div>
          <div>
            <div className="ac-ledger-sec-head">
              <span>{t(locale, 'stats.commands')} & {t(locale, 'tab.fleet')}</span>
              <span className="ac-link-btn" style={{ fontSize: 11 }}>{DEMO_SNAPSHOT.fleet.nodes.length} agents</span>
            </div>
            <div className="ac-ledger-chips">
              {topProgs.map(([name, count]) => (
                <span key={name} className="ac-ledger-chip"><span>{name}</span><b>{count}</b></span>
              ))}
              <span className="ac-ledger-chip"><span>{t(locale, 'stats.compactions')}</span><b>{DEMO_SNAPSHOT.compactions}</b></span>
            </div>
          </div>
        </div>
      </div>

      <TokenDonutCard
        locale={locale}
        byRing={DEMO_SNAPSHOT.tokens.byRing}
        totalBilled={DEMO_SNAPSHOT.tokens.totalBilledTokens}
        cacheHitRate={DEMO_SNAPSHOT.tokens.cacheHitRate}
        uncached={DEMO_SNAPSHOT.tokens.uncachedInputTokens}
        cacheRead={DEMO_SNAPSHOT.tokens.cacheReadTokens}
        output={DEMO_SNAPSHOT.tokens.outputTokens}
      />

      <TimingDonutCard
        locale={locale}
        wallMs={DEMO_SNAPSHOT.timing.wallMs}
        modelMs={DEMO_SNAPSHOT.timing.modelMs}
        toolsMs={DEMO_SNAPSHOT.timing.toolsMs}
        otherMs={DEMO_SNAPSHOT.timing.otherMs}
        avgTps={DEMO_SNAPSHOT.timing.avgTps}
        spans={DEMO_SNAPSHOT.timing.spans}
      />
    </div>
  )
}

function CurrentContextCard({ locale }: { locale: Locale }) {
  return (
    <div className="ac-card">
      <div className="ac-card-hdr">
        <span className="ac-card-title">{t(locale, 'overview.title')}</span>
        <span className="ac-card-sub">
          {fmtTokens(DEMO_SNAPSHOT.current.total)} / {fmtTokens(DEMO_SNAPSHOT.current.contextWindow)}
        </span>
      </div>
      <StackedCompositionBar
        locale={locale}
        categories={{
          system: DEMO_SNAPSHOT.current.system,
          tools: DEMO_SNAPSHOT.current.tools,
          user: DEMO_SNAPSHOT.current.user,
          inject: DEMO_SNAPSHOT.current.inject,
          skill: DEMO_SNAPSHOT.current.skill,
          assistant: DEMO_SNAPSHOT.current.assistant,
          tool: DEMO_SNAPSHOT.current.tool,
        }}
        contextWindow={DEMO_SNAPSHOT.current.contextWindow}
        maxOutputTokens={DEMO_SNAPSHOT.current.maxOutputTokens}
        total={DEMO_SNAPSHOT.current.total}
      />
    </div>
  )
}

function HarnessApp() {
  const params = new URLSearchParams(window.location.search)
  const shot = params.get('shot') ?? 'context-overview'
  const locale: Locale = params.get('lang') === 'en' ? 'en' : 'zh'
  const [pinnedStep, setPinnedStep] = useState<number | null>(
    shot === 'context-timeline-delta' ? 6 : shot === 'context-overview' ? 4 : null,
  )

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'light')
    const run = async () => {
      await new Promise(r => setTimeout(r, 80))

      if (shot === 'context-browser') {
        // Expand Thinking+Tools assistant row & dsh_run tool result; keep list unclipped
        const listEl = document.querySelector('.ac-browser-list') as HTMLElement | null
        if (listEl) listEl.style.maxHeight = 'none'
        const headers = Array.from(document.querySelectorAll('.ac-row-top')) as HTMLElement[]
        const asstRow = headers.find(el => el.textContent?.includes('Thinking + DSH'))
        asstRow?.click()
        const dshRow = headers.find(el => el.textContent?.includes('dsh_run'))
        dshRow?.click()
      } else if (shot === 'file-activity-commands') {
        const firstChevBtn = document.querySelector('.ac-file-row button.ac-btn') as HTMLElement | null
        firstChevBtn?.click()
      } else if (shot === 'trajectory-replay') {
        const expandSubBtn = Array.from(document.querySelectorAll('button')).find(el =>
          el.textContent?.includes('展开 DSH 内部执行轨迹') || el.textContent?.includes('Expand DSH Sub-Trajectory'),
        ) as HTMLElement | undefined
        expandSubBtn?.click()
        const rows = Array.from(document.querySelectorAll('.ac-traj-node > .ac-row-top')) as HTMLElement[]
        const dshStepRow = rows.find(el => el.textContent?.includes('dsh_run'))
        dshStepRow?.click()
      }

      await new Promise(r => setTimeout(r, 220))
      window.__SHOT_READY__ = true
    }
    void run()
  }, [shot])

  const prefs: UserPreferences = {
    locale,
    currency: 'cny',
    defaultRange: '30d',
    defaultGranularity: 'step',
    defaultTimelineMode: 'total',
    showDurationCurve: true,
    autoRefreshMs: 5000,
  }

  return (
    <div id="shot-root" style={{ background: '#f4f6fa', padding: shot === 'settings-modal' ? 0 : 12 }}>
      {shot === 'context-insights' && (
        <DemoShell activeTab="insights" locale={locale}>
          <InsightsView
            locale={locale}
            currency="cny"
            overview={DEMO_OVERVIEW}
            range="30d"
            sourceFilter="all"
            selectedDay={null}
            onChangeRange={() => {}}
            onChangeSource={() => {}}
            onSelectDay={() => {}}
            onOpenSession={() => {}}
          />
        </DemoShell>
      )}

      {shot === 'context-overview' && (
        <DemoShell activeTab="context" locale={locale}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <StatsGrid3 locale={locale} />
            <CurrentContextCard locale={locale} />
            <TimelineCard
              locale={locale}
              requests={DEMO_SNAPSHOT.requests}
              pinnedStep={pinnedStep}
              onSelectStep={setPinnedStep}
              onJumpTrajectory={() => {}}
              defaultGranularity="step"
              defaultMode="total"
              defaultDurationCurve={true}
            />
          </div>
        </DemoShell>
      )}

      {shot === 'token-timing-stats' && <StatsGrid3 locale={locale} />}

      {shot === 'current-context' && <CurrentContextCard locale={locale} />}

      {shot === 'context-timeline-delta' && (
        <TimelineCard
          locale={locale}
          requests={DEMO_SNAPSHOT.requests}
          pinnedStep={pinnedStep}
          onSelectStep={setPinnedStep}
          onJumpTrajectory={() => {}}
          defaultGranularity="step"
          defaultMode="delta"
          defaultDurationCurve={true}
        />
      )}

      {shot === 'context-browser' && (
        <ContextBrowserCard
          app={mockApp}
          locale={locale}
          sessionId={DEMO_SNAPSHOT.id}
          sessionKind="antigravity"
          items={DEMO_SNAPSHOT.browserItems}
          pinnedStep={4}
          onClearPin={() => {}}
          onInspectDsh={() => {}}
          onJumpTrajectory={() => {}}
        />
      )}

      {shot === 'context-events' && (
        <EventsCard locale={locale} events={DEMO_SNAPSHOT.events} onJumpTrajectory={() => {}} />
      )}

      {shot === 'file-activity-commands' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <FileActivityCard app={mockApp} locale={locale} files={DEMO_SNAPSHOT.files} />
          <CommandExecutionsCard
            locale={locale}
            commands={DEMO_SNAPSHOT.commands}
            programTally={DEMO_SNAPSHOT.programTally}
          />
        </div>
      )}

      {shot === 'trajectory-replay' && (
        <DemoShell activeTab="trajectory" locale={locale}>
          <TrajectoryView
            app={mockApp}
            locale={locale}
            sessionId={DEMO_SNAPSHOT.id}
            sessionKind="antigravity"
            steps={DEMO_SNAPSHOT.trajectory}
            highlightStep={3}
            onLocateContext={() => {}}
            onInspectDsh={() => {}}
          />
        </DemoShell>
      )}

      {shot === 'dsh-mcp-inspector' && (
        <DemoShell activeTab="dsh" locale={locale}>
          <DshMcpView
            app={mockApp}
            locale={locale}
            currency="cny"
            sessionDshCalls={DEMO_SNAPSHOT.dshCalls}
            initialDshSessionId="dsh-sess-demo-01"
            onOpenDshAsMainSession={() => {}}
          />
        </DemoShell>
      )}

      {shot === 'fleet-overview' && (
        <DemoShell activeTab="fleet" locale={locale}>
          <FleetView
            locale={locale}
            currency="cny"
            snapshot={DEMO_SNAPSHOT}
            onInspectDsh={() => {}}
          />
        </DemoShell>
      )}

      {shot === 'settings-modal' && (
        <div style={{ position: 'relative', width: 920, height: 500, overflow: 'hidden', background: '#eef1f6' }}>
          <div style={{ opacity: 0.45, pointerEvents: 'none', padding: 12 }}>
            <DemoShell activeTab="context" locale={locale}>
              <StatsGrid3 locale={locale} />
            </DemoShell>
          </div>
          <SettingsModal prefs={prefs} onSave={() => {}} onClose={() => {}} />
        </div>
      )}
    </div>
  )
}

const el = document.getElementById('root')
if (el) createRoot(el).render(<HarnessApp />)
