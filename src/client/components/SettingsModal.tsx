import { useState } from 'react'
import { t } from '../../shared/i18n.js'
import type { TimelineMetric, UserPreferences } from '../../shared/types.js'

export function SettingsModal({
  prefs,
  onSave,
  onClose,
}: {
  prefs: UserPreferences
  onSave: (next: UserPreferences) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<UserPreferences>(prefs)
  const loc = draft.locale

  return (
    <div className="ac-modal-backdrop" onClick={onClose}>
      <div className="ac-modal" onClick={e => e.stopPropagation()}>
        <div className="ac-card-hdr">
          <span className="ac-card-title">{t(loc, 'settings.title')}</span>
          <button className="ac-btn sm" onClick={onClose}>{t(loc, 'settings.close')}</button>
        </div>

        <div className="ac-form-row">
          <span>{t(loc, 'settings.locale')}</span>
          <select
            className="ac-select"
            value={draft.locale}
            onChange={e => setDraft({ ...draft, locale: e.target.value as 'zh' | 'en' })}
          >
            <option value="zh">简体中文</option>
            <option value="en">English</option>
          </select>
        </div>

        <div className="ac-form-row">
          <span>{t(loc, 'settings.currency')}</span>
          <select
            className="ac-select"
            value={draft.currency}
            onChange={e => setDraft({ ...draft, currency: e.target.value as 'cny' | 'usd' })}
          >
            <option value="cny">CNY (¥)</option>
            <option value="usd">USD ($)</option>
          </select>
        </div>

        <div className="ac-form-row">
          <span>{t(loc, 'settings.range')}</span>
          <select
            className="ac-select"
            value={draft.defaultRange}
            onChange={e => setDraft({ ...draft, defaultRange: e.target.value as UserPreferences['defaultRange'] })}
          >
            <option value="today">{t(loc, 'insights.today')}</option>
            <option value="7d">{t(loc, 'insights.7d')}</option>
            <option value="30d">{t(loc, 'insights.30d')}</option>
            <option value="all">{t(loc, 'insights.all')}</option>
          </select>
        </div>

        <div className="ac-form-row">
          <span>{t(loc, 'settings.granularity')}</span>
          <select
            className="ac-select"
            value={draft.defaultGranularity}
            onChange={e => setDraft({ ...draft, defaultGranularity: e.target.value as 'step' | 'turn' })}
          >
            <option value="step">{t(loc, 'timeline.step')}</option>
            <option value="turn">{t(loc, 'timeline.turn')}</option>
          </select>
        </div>

        <div className="ac-form-row">
          <span>{t(loc, 'settings.mode')}</span>
          <select
            className="ac-select"
            value={draft.defaultTimelineMode}
            onChange={e => setDraft({ ...draft, defaultTimelineMode: e.target.value as 'total' | 'delta' })}
          >
            <option value="total">{t(loc, 'timeline.total')}</option>
            <option value="delta">{t(loc, 'timeline.delta')}</option>
          </select>
        </div>

        <div className="ac-form-row">
          <span>{t(loc, 'timeline.metric')}</span>
          <select
            className="ac-select"
            value={draft.defaultTimelineMetric ?? (draft.showDurationCurve ? 'duration' : 'none')}
            onChange={e => {
              const m = e.target.value as TimelineMetric
              setDraft({ ...draft, defaultTimelineMetric: m, showDurationCurve: m !== 'none' })
            }}
          >
            <option value="duration">{t(loc, 'timeline.metricDuration')}</option>
            <option value="throughput">{t(loc, 'timeline.metricThroughput')}</option>
            <option value="cache">{t(loc, 'timeline.metricCache')}</option>
            <option value="none">{t(loc, 'timeline.metricNone')}</option>
          </select>
        </div>

        <div className="ac-form-row">
          <span>{t(loc, 'settings.autoRefresh')}</span>
          <select
            className="ac-select"
            value={String(draft.autoRefreshMs)}
            onChange={e => setDraft({ ...draft, autoRefreshMs: Number(e.target.value) })}
          >
            <option value="0">Off</option>
            <option value="3000">3s</option>
            <option value="5000">5s</option>
            <option value="15000">15s</option>
          </select>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
          <button className="ac-btn" onClick={onClose}>{t(loc, 'settings.close')}</button>
          <button className="ac-btn on" onClick={() => onSave(draft)}>{t(loc, 'settings.save')}</button>
        </div>
      </div>
    </div>
  )
}
