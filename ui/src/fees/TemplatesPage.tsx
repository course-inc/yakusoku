import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api'
import { navigate } from '../navigate'
import {
  CHANNEL_NAMES,
  deleteTemplate,
  isBuiltin,
  listSavedTemplates,
  mergeTemplates,
  PLACEHOLDERS,
  renderSubject,
  renderTemplate,
  saveTemplate,
  smsCharacterCount,
  smsPartCount,
  templateProblems,
  type NotificationChannel,
  type NotificationTemplate,
  type TemplateDraft,
} from './templates'

function message(error: unknown) {
  if (error instanceof ApiError && error.status === 403) {
    return 'このアカウントには雛形を保存する権限がありません。Field で請求書を作れる権限（accounting:CreateInvoice）が必要です。'
  }
  if (error instanceof ApiError && error.status === 409) return '同じ名前の雛形がもうあります。別の名前にしてください。'
  return error instanceof Error ? error.message : String(error)
}

const SAMPLE = {
  company: 'サンプルゴルフ場',
  amount: '5,000',
  dueDate: '2026-12-31',
  customerName: '山田 太郎',
  reservation: '12/20 8:00 スタート 4名',
}
const STAND_INS = { invoiceNumber: 'INV-000123', contact: 'サンプルゴルフ場（0120-000-000）' }

type Editing = { id: string | null; draft: TemplateDraft }

function emptyDraft(channel: NotificationChannel): TemplateDraft {
  return { channel, name: '', subject: channel === 'email' ? '【{company}】キャンセル料のご案内' : '', body: '', isDefault: false }
}

/** Add, change and remove the SMS and email wording the fee screens offer. Field keeps them. */
export function TemplatesPage() {
  const [channel, setChannel] = useState<NotificationChannel>('sms')
  const [saved, setSaved] = useState<NotificationTemplate[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    Promise.all([listSavedTemplates('sms'), listSavedTemplates('email')])
      .then(([sms, email]) => { if (!cancelled) setSaved([...sms, ...email]) })
      .catch(reason => { if (!cancelled) setLoadError(message(reason)) })
    return () => { cancelled = true }
  }, [reload])

  const templates = useMemo(
    () => mergeTemplates(channel, (saved ?? []).filter(item => item.channel === channel)),
    [channel, saved],
  )

  function edit(template: NotificationTemplate) {
    setNotice(null)
    setEditing({
      // A built-in one is saved as a new template of the same name, which takes its place.
      id: isBuiltin(template) ? null : template.id,
      draft: { channel: template.channel, name: template.name, subject: template.subject, body: template.body, isDefault: template.isDefault === true },
    })
  }

  function switchChannel(next: NotificationChannel) {
    setChannel(next)
    setEditing(null)
    setNotice(null)
  }

  return (
    <section className="stack">
      <div className="page-head">
        <div>
          <h1>文面の雛形</h1>
          <p className="muted">請求を送るときの SMS とメールの文面を、雛形として追加・変更できます。雛形は Field に保存され、請求を作る画面で選べます。</p>
        </div>
        <button className="secondary" onClick={() => navigate('')}>キャンセル料に戻る</button>
      </div>
      <div className="toolbar">
        <div className="segmented" role="tablist">
          {(['sms', 'email'] as const).map(value => (
            <button
              key={value}
              role="tab"
              aria-selected={channel === value}
              className={channel === value ? 'active' : 'secondary'}
              onClick={() => switchChannel(value)}
            >
              {CHANNEL_NAMES[value]}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button onClick={() => { setNotice(null); setEditing({ id: null, draft: emptyDraft(channel) }) }}>雛形を追加</button>
      </div>
      {notice ? <p className="notice">{notice}</p> : null}
      {loadError ? (
        <div className="error">{loadError} <button className="link" onClick={() => setReload(n => n + 1)}>もう一度</button></div>
      ) : saved === null ? <p>読み込んでいます…</p> : (
        <div className="template-layout">
          <ul className="template-list">
            {templates.map(template => (
              <li key={template.id}>
                <button
                  className={`template-item${editing && editing.draft.name === template.name && editing.draft.channel === template.channel ? ' active' : ''}`}
                  onClick={() => edit(template)}
                >
                  <strong>{template.name}</strong>
                  <span className="muted small">
                    {isBuiltin(template) ? '標準' : '保存ずみ'}
                    {template.isDefault ? '・最初に選ばれる' : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {editing ? (
            <TemplateEditor
              key={`${editing.id ?? 'new'}:${editing.draft.channel}:${editing.draft.name}`}
              editing={editing}
              onCancel={() => setEditing(null)}
              onSaved={(template, replacedId) => {
                setSaved(previous => [
                  ...(previous ?? [])
                    .filter(item => item.id !== template.id && item.id !== replacedId)
                    // Only one default per channel, as Field keeps it.
                    .map(item => template.isDefault && item.channel === template.channel ? { ...item, isDefault: false } : item),
                  template,
                ])
                setEditing({ id: template.id, draft: { ...editing.draft, name: template.name, subject: template.subject, body: template.body, isDefault: template.isDefault === true } })
                setNotice(`「${template.name}」を保存しました。請求を作る画面で選べます。`)
              }}
              onDeleted={template => {
                setSaved(previous => (previous ?? []).filter(item => item.id !== template.id))
                setEditing(null)
                setNotice(`「${template.name}」を削除しました。`)
              }}
            />
          ) : (
            <div className="panel muted">左の雛形を選ぶと、文面を直せます。新しく作るときは「雛形を追加」を押してください。</div>
          )}
        </div>
      )}
    </section>
  )
}

function TemplateEditor({ editing, onCancel, onSaved, onDeleted }: {
  editing: Editing
  onCancel: () => void
  onSaved: (template: NotificationTemplate, replacedId: string | null) => void
  onDeleted: (template: NotificationTemplate) => void
}) {
  const [draft, setDraft] = useState(editing.draft)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const sms = draft.channel === 'sms'
  const problems = templateProblems(draft)
  const preview = renderTemplate(draft, SAMPLE, STAND_INS)

  function update(patch: Partial<TemplateDraft>) {
    setDraft(current => ({ ...current, ...patch }))
  }

  function insert(key: string) {
    const text = `{${key}}`
    const element = bodyRef.current
    const start = element?.selectionStart ?? draft.body.length
    const end = element?.selectionEnd ?? draft.body.length
    update({ body: draft.body.slice(0, start) + text + draft.body.slice(end) })
    requestAnimationFrame(() => {
      element?.focus()
      element?.setSelectionRange(start + text.length, start + text.length)
    })
  }

  async function save() {
    setTouched(true)
    if (problems.length > 0) return
    setBusy(true)
    setError(null)
    try {
      onSaved(await saveTemplate(editing.id, draft), editing.id)
    } catch (reason) {
      setError(message(reason))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!editing.id) return
    if (!window.confirm(`「${draft.name}」を削除します。元に戻せません。よろしいですか？`)) return
    setBusy(true)
    setError(null)
    try {
      await deleteTemplate({ id: editing.id, channel: draft.channel })
      onDeleted({ id: editing.id, channel: draft.channel, name: editing.draft.name, subject: '', body: '' })
    } catch (reason) {
      setError(message(reason))
      setBusy(false)
    }
  }

  return (
    <div className="panel stack form">
      <h2>{editing.id ? '雛形を直す' : '雛形を追加する'}（{CHANNEL_NAMES[draft.channel]}）</h2>
      <label>雛形の名前
        <input value={draft.name} onChange={e => update({ name: e.target.value })} placeholder="例: 雨天中止のご案内" />
        <small className="hint">標準の雛形と同じ名前で保存すると、その標準の雛形の代わりに使われます。</small>
      </label>
      {sms ? null : (
        <label>件名
          <input value={draft.subject} onChange={e => update({ subject: e.target.value })} />
        </label>
      )}
      <label>本文
        <textarea ref={bodyRef} rows={sms ? 5 : 14} value={draft.body} onChange={e => update({ body: e.target.value })} />
      </label>
      <div className="placeholder-chips">
        <span className="muted small">差し込み:</span>
        {PLACEHOLDERS.filter(item => !(sms && item.emailOnly)).map(item => (
          <button key={item.key} type="button" className="chip" onClick={() => insert(item.key)}>{item.label}</button>
        ))}
      </div>
      {sms ? (
        <p className="muted small">
          見本の長さ {smsCharacterCount(preview)} 文字・{smsPartCount(preview)} 通分。支払いリンクを入れないと、最後に自動で付きます。
        </p>
      ) : <p className="muted small">支払いリンクを入れないと、最後に自動で付きます。</p>}
      <label className="check">
        <input type="checkbox" checked={draft.isDefault} onChange={e => update({ isDefault: e.target.checked })} />
        <span>請求を作る画面で、最初からこの雛形を選んでおく</span>
      </label>
      <div className="message-preview" aria-label="送られる文面の見本">
        <span className="muted small">送られる文面の見本</span>
        {sms ? null : <div className="message-preview-subject">{renderSubject(draft.subject, SAMPLE)}</div>}
        <pre>{preview}</pre>
      </div>
      {touched && problems.length > 0 ? (
        <ul className="alert danger">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      <div className="actions tight">
        <button disabled={busy} onClick={() => void save()}>{busy ? '保存しています…' : '保存する'}</button>
        <button className="secondary" disabled={busy} onClick={onCancel}>閉じる</button>
        {editing.id ? <button className="danger" disabled={busy} onClick={() => void remove()}>削除する</button> : null}
      </div>
    </div>
  )
}
