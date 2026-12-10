import { useEffect, useState } from 'react'
import { ApiError } from '../api'
import { navigate } from '../navigate'
import { yen } from './models'
import {
  collectionRate,
  DIGEST_MAX_RECIPIENTS,
  digestProblems,
  getDigestSettings,
  getSummary,
  monthLabel,
  parseRecipients,
  saveDigestSettings,
  SUMMARY_MONTHS,
  totalOf,
  WEEKDAYS,
  type DigestSettings,
  type FeeSummary,
} from './results'

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function rate(value: number | null) {
  return value === null ? '—' : `${value}%`
}

/** How many fees were sent each month, and how much of it has come in. */
export function MonthlyResultsPage() {
  const [summary, setSummary] = useState<FeeSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    setError(null)
    getSummary()
      .then(value => { if (!cancelled) setSummary(value) })
      .catch(reason => { if (!cancelled) setError(message(reason)) })
    return () => { cancelled = true }
  }, [reload])

  const total = summary ? totalOf(summary.months) : null

  return (
    <section className="stack">
      <div className="page-head">
        <div>
          <h1>月次実績</h1>
          <p className="muted">請求を送った月ごとに、何件・いくら請求して、いくら回収できたかです。取り消した請求は数えません。</p>
        </div>
        <button className="secondary" onClick={() => navigate('')}>キャンセル料に戻る</button>
      </div>
      {error ? (
        <div className="error">{error} <button className="link" onClick={() => setReload(n => n + 1)}>もう一度</button></div>
      ) : !summary || !total ? (
        <p>読み込んでいます…</p>
      ) : (
        <>
          <div className="metrics">
            <div className="metric"><span>直近{SUMMARY_MONTHS}か月の請求</span><strong>{total.sentCount} 件 / {yen(total.billedAmount, summary.currency)}</strong></div>
            <div className="metric metric-success"><span>回収ずみ</span><strong>{yen(total.collectedAmount, summary.currency)}</strong></div>
            <div className={`metric${total.unpaidAmount > 0 ? ' metric-warning' : ''}`}><span>未回収</span><strong>{yen(total.unpaidAmount, summary.currency)}</strong></div>
            <div className="metric"><span>回収率</span><strong>{rate(collectionRate(total))}</strong></div>
          </div>
          <div className="panel">
            <table className="table">
              <thead>
                <tr>
                  <th>送った月</th>
                  <th className="num">請求した人数</th>
                  <th className="num">請求額</th>
                  <th className="num">回収ずみ</th>
                  <th className="num">未回収</th>
                  <th className="num">回収率</th>
                </tr>
              </thead>
              <tbody>
                {summary.months.map(month => (
                  <tr key={month.month}>
                    <td>{monthLabel(month.month)}</td>
                    <td className="num">{month.sentCount} 件</td>
                    <td className="num">{yen(month.billedAmount, summary.currency)}</td>
                    <td className="num">{month.paidCount} 件 / {yen(month.collectedAmount, summary.currency)}</td>
                    <td className="num">{month.unpaidCount} 件 / {yen(month.unpaidAmount, summary.currency)}</td>
                    <td className="num">{rate(collectionRate(month))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">未回収は、送ったあとまだ支払われていない請求です（期限すぎを含みます）。</p>
        </>
      )}
    </section>
  )
}

/** Who gets Field's weekly list of unpaid and recently paid fees, and on which day. */
export function WeeklyEmailPage() {
  const [settings, setSettings] = useState<DigestSettings | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    getDigestSettings()
      .then(value => { if (!cancelled) setSettings(value) })
      .catch(reason => { if (!cancelled) setLoadError(message(reason)) })
    return () => { cancelled = true }
  }, [reload])

  return (
    <section className="stack narrow">
      <div className="page-head">
        <div>
          <h1>週次メール</h1>
          <p className="muted">決めた曜日に、まだ支払われていない請求と、直近7日に支払われた請求の一覧をメールで送ります。メールの送信は Field が行います。</p>
        </div>
        <button className="secondary" onClick={() => navigate('')}>キャンセル料に戻る</button>
      </div>
      <div className="panel">
        {loadError ? (
          <div className="error">{loadError} <button className="link" onClick={() => setReload(n => n + 1)}>もう一度</button></div>
        ) : settings ? (
          <DigestForm settings={settings} onSaved={setSettings} />
        ) : <p>読み込んでいます…</p>}
      </div>
    </section>
  )
}

function DigestForm({ settings, onSaved }: { settings: DigestSettings; onSaved: (settings: DigestSettings) => void }) {
  const [enabled, setEnabled] = useState(settings.enabled)
  const [weekday, setWeekday] = useState(settings.weekday)
  const [recipientsText, setRecipientsText] = useState(settings.recipients.join('\n'))
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const draft: DigestSettings = { enabled, weekday, recipients: parseRecipients(recipientsText) }
  const problems = digestProblems(draft)

  async function save() {
    setTouched(true)
    setDone(null)
    if (problems.length > 0) return
    setSaving(true)
    setError(null)
    try {
      const saved = await saveDigestSettings(draft)
      onSaved(saved)
      setRecipientsText(saved.recipients.join('\n'))
      setTouched(false)
      setDone(saved.enabled ? '保存しました。次の送る日から届きます。' : '保存しました。週次メールは送りません。')
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 403
        ? 'このアカウントには週次メールの設定を変える権限がありません。管理者に頼んでください。'
        : message(reason))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="stack form">
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={e => { setEnabled(e.target.checked); setDone(null) }} />
        <span><strong>週次メールを送る</strong><br /><small>はじめは送らない設定です。</small></span>
      </label>
      <label>送る曜日
        <select value={weekday} onChange={e => { setWeekday(Number(e.target.value)); setDone(null) }}>
          {WEEKDAYS.map(day => <option key={day.value} value={day.value}>{day.label}</option>)}
        </select>
        <small className="hint">日本時間の朝9時ごろに送ります。</small>
      </label>
      <label>送り先のメールアドレス
        <textarea
          rows={4}
          placeholder={'front@example.com\nkeiri@example.com'}
          value={recipientsText}
          onChange={e => { setRecipientsText(e.target.value); setDone(null) }}
        />
        <small className="hint">1 行に 1 件、{DIGEST_MAX_RECIPIENTS} 件まで入れられます。</small>
      </label>
      {touched && problems.length > 0 ? (
        <ul className="alert danger">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      {done ? <p className="notice">{done}</p> : null}
      <div className="actions tight">
        <button disabled={saving} onClick={() => void save()}>{saving ? '保存しています…' : '保存する'}</button>
      </div>
    </div>
  )
}
