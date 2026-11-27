import type { App } from '@modelcontextprotocol/ext-apps'
import { useState } from 'react'
import { fmtPct, fmtTokens } from '../../shared/categories.js'
import { t } from '../../shared/i18n.js'
import { formatCost } from '../../shared/pricing.js'
import type { CostCurrency, Locale, SessionSnapshot, TimelineGranularity, TimelineMode } from '../../shared/types.js'
import { CommandExecutionsCard, ContextBrowserCard, EventsCard, FileActivityCard } from './DetailCards.js'
import { TimelineCard } from './TimelineCard.js'
import { StackedCompositionBar, TimingDonutCard, TokenDonutCard } from './shared.js'

export function ContextView({
  app,
  locale,
  currency,
  snapshot,
  defaultGranularity,
  defaultMode,
  defaultDurationCurve,
  onInspectDsh,
  onOpenFleet,
}: {
  app: App
  locale: Locale
  currency: CostCurrency
  snapshot: SessionSnapshot
  defaultGranularity: TimelineGranularity
  defaultMode: TimelineMode
  defaultDurationCurve: boolean
  onInspectDsh: (sessionId?: string, jobId?: string) => void
  onOpenFleet: () => void
}) {
  const [pinnedStep, setPinnedStep] = useState<number | null>(null)
  const pctUsed = snapshot.current.contextWindow > 0 ? snapshot.current.total / snapshot.current.contextWindow : 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ac-grid-3">
        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'stats.title')}</span>
            <span className="ac-card-sub">{snapshot.model ?? snapshot.kind}</span>
          </div>
          <div className="ac-kpi-grid">
            <div className="ac-stat">
              <span className="ac-stat-lbl">{t(locale, 'stats.turns')}</span>
              <span className="ac-stat-val">{snapshot.turns}</span>
              <span className="ac-stat-sub">{t(locale, 'stats.steps')}: {snapshot.steps}</span>
            </div>
            <div className="ac-stat">
              <span className="ac-stat-lbl">{t(locale, 'stats.toolCalls')}</span>
              <span className="ac-stat-val">{snapshot.toolCalls}</span>
              <span className="ac-stat-sub">{t(locale, 'stats.answers')}: {snapshot.answers}</span>
            </div>
            <div className="ac-stat">
              <span className="ac-stat-lbl">{t(locale, 'stats.cost')}</span>
              <span className="ac-stat-val">{formatCost(snapshot.costUsd, currency)}</span>
              <span className="ac-stat-sub">{t(locale, 'stats.cacheHit')}: {fmtPct(snapshot.tokens.cacheHitRate)}</span>
            </div>
            <div className="ac-stat">
              <span className="ac-stat-lbl">{t(locale, 'stats.dshCalls')}</span>
              <span className="ac-stat-val">{snapshot.dshCallCount}</span>
              <span className="ac-stat-sub">
                <button className="ac-link-btn" onClick={onOpenFleet}>
                  {t(locale, 'tab.fleet')} ({snapshot.fleet.nodes.length})
                </button>
              </span>
            </div>
          </div>
        </div>

        <TokenDonutCard
          locale={locale}
          byRing={snapshot.tokens.byRing}
          totalBilled={snapshot.tokens.totalBilledTokens}
          cacheHitRate={snapshot.tokens.cacheHitRate}
          uncached={snapshot.tokens.uncachedInputTokens}
          cacheRead={snapshot.tokens.cacheReadTokens}
          output={snapshot.tokens.outputTokens}
        />

        <TimingDonutCard
          locale={locale}
          wallMs={snapshot.timing.wallMs}
          modelMs={snapshot.timing.modelMs}
          toolsMs={snapshot.timing.toolsMs}
          otherMs={snapshot.timing.otherMs}
          avgTps={snapshot.timing.avgTps}
        />
      </div>

      <div className="ac-card">
        <div className="ac-card-hdr">
          <span className="ac-card-title">{t(locale, 'overview.title')}</span>
          <span className="ac-card-sub">
            {fmtTokens(snapshot.current.total)} / {fmtTokens(snapshot.current.contextWindow)} ({fmtPct(pctUsed)})
          </span>
        </div>
        <StackedCompositionBar
          locale={locale}
          categories={{
            system: snapshot.current.system,
            tools: snapshot.current.tools,
            user: snapshot.current.user,
            inject: snapshot.current.inject,
            skill: snapshot.current.skill,
            assistant: snapshot.current.assistant,
            tool: snapshot.current.tool,
          }}
          contextWindow={snapshot.current.contextWindow}
          maxOutputTokens={snapshot.current.maxOutputTokens}
          total={snapshot.current.total}
        />
      </div>

      <TimelineCard
        locale={locale}
        requests={snapshot.requests}
        pinnedStep={pinnedStep}
        onSelectStep={setPinnedStep}
        defaultGranularity={defaultGranularity}
        defaultMode={defaultMode}
        defaultDurationCurve={defaultDurationCurve}
      />

      <ContextBrowserCard
        app={app}
        locale={locale}
        sessionId={snapshot.id}
        sessionKind={snapshot.kind}
        items={snapshot.browserItems}
        pinnedStep={pinnedStep}
        onClearPin={() => setPinnedStep(null)}
        onInspectDsh={onInspectDsh}
      />

      <div className="ac-grid-2">
        <EventsCard locale={locale} events={snapshot.events} />
        <FileActivityCard app={app} locale={locale} files={snapshot.files} />
      </div>

      <CommandExecutionsCard locale={locale} commands={snapshot.commands} programTally={snapshot.programTally} />
    </div>
  )
}
