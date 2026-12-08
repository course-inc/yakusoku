import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { navigate } from '../navigate'
import { createFee, fulfillFee, getFee, listFees, sendFee, voidFee } from './api'
import {
  isOpen,
  newIdempotencyKey,
  STATUS_LABELS,
  statusLabel,
  validateNewFee,
  yen,
  type FeeInvoice,
  type NewFeeInput,
} from './models'

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`status status-${status.toLowerCase()}`}>{statusLabel(status)}</span>
}

export function FeeListPage() {
  const [status, setStatus] = useState('')
  const [items, setItems] = useState<FeeInvoice[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setItems(null)
    setError(null)
    listFees(status || undefined)
      .then(list => { if (!cancelled) setItems(list.items) })
      .catch(err => { if (!cancelled) setError(message(err)) })
    return () => { cancelled = true }
  }, [status])

  return (
    <section>
      <div className="page-head">
        <h1>キャンセル料一覧</h1>
        <button onClick={() => navigate('new')}>新規作成</button>
      </div>
      <label className="filter">
        状態
        <select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">すべて</option>
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      {error ? <p className="error">{error}</p>
        : items === null ? <p>読み込み中…</p>
        : items.length === 0 ? <p className="muted">キャンセル料はまだありません。</p>
        : (
          <table className="table">
            <thead>
              <tr><th>請求番号</th><th>お名前</th><th>内容</th><th className="num">金額</th><th>期限</th><th>状態</th></tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id} onClick={() => navigate(`fees/${encodeURIComponent(item.id)}`)}>
                  <td>{item.invoiceNumber}</td>
                  <td>{item.clientName ?? '—'}</td>
                  <td>{item.lineItems[0]?.description ?? ''}</td>
                  <td className="num">{yen(item.totalAmount)}</td>
                  <td>{item.dueDate}</td>
                  <td><StatusBadge status={item.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </section>
  )
}

function defaultDueDate() {
  const date = new Date()
  date.setDate(date.getDate() + 7)
  return date.toLocaleDateString('sv-SE')
}

export function NewFeePage() {
  const [input, setInput] = useState<NewFeeInput>({
    name: '',
    phone: '',
    email: '',
    amount: 0,
    description: 'キャンセル料',
    dueDate: defaultDueDate(),
    notes: '',
    sendSms: true,
    sendEmail: false,
  })
  // One key per form: a second press after a lost response reaches the same
  // invoice instead of billing twice. Editing the form starts a new charge.
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const problems = useMemo(() => validateNewFee(input), [input])
  const [touched, setTouched] = useState(false)

  function update<K extends keyof NewFeeInput>(key: K, value: NewFeeInput[K]) {
    setInput(current => ({ ...current, [key]: value }))
    setIdempotencyKey(newIdempotencyKey())
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (problems.length > 0) return
    setBusy(true)
    setError(null)
    try {
      const created = await createFee(input, idempotencyKey)
      navigate(`fees/${encodeURIComponent(created.id)}`)
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }

  return (
    <section>
      <div className="page-head">
        <h1>キャンセル料を請求</h1>
        <button className="secondary" onClick={() => navigate('')}>一覧へ戻る</button>
      </div>
      <form className="form narrow" onSubmit={submit}>
        <label>お名前<input value={input.name} onChange={e => update('name', e.target.value)} /></label>
        <label>携帯電話番号<input inputMode="tel" placeholder="090-1234-5678" value={input.phone} onChange={e => update('phone', e.target.value)} /></label>
        <label>メールアドレス<input type="email" value={input.email} onChange={e => update('email', e.target.value)} /></label>
        <label>金額（円・税込）
          <input inputMode="numeric" value={input.amount || ''} onChange={e => update('amount', Number(e.target.value.replace(/[^\d]/g, '')) || 0)} />
        </label>
        <label>内容<input value={input.description} onChange={e => update('description', e.target.value)} /></label>
        <label>支払期限<input type="date" value={input.dueDate} onChange={e => update('dueDate', e.target.value)} /></label>
        <label>メモ（社内用）<textarea rows={3} value={input.notes} onChange={e => update('notes', e.target.value)} /></label>
        <fieldset>
          <legend>支払いリンクの送り方</legend>
          <label className="check"><input type="checkbox" checked={input.sendSms} onChange={e => update('sendSms', e.target.checked)} />SMS</label>
          <label className="check"><input type="checkbox" checked={input.sendEmail} onChange={e => update('sendEmail', e.target.checked)} />メール</label>
        </fieldset>
        {touched && problems.length > 0 ? (
          <ul className="error">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
        ) : null}
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" disabled={busy}>{busy ? '作成中…' : `${input.amount > 0 ? yen(input.amount) : ''} を請求する`}</button>
      </form>
    </section>
  )
}

export function FeeDetailPage({ id }: { id: string }) {
  const [fee, setFee] = useState<FeeInvoice | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setFee(await getFee(id))
      setError(null)
    } catch (err) {
      setError(message(err))
    }
  }, [id])

  useEffect(() => { void load() }, [load])

  async function run(action: () => Promise<FeeInvoice>, done: string) {
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      setFee(await action())
      setNotice(done)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  if (!fee) {
    return error ? <p className="error">{error}</p> : <p>読み込み中…</p>
  }

  const open = isOpen(fee.status)
  return (
    <section>
      <div className="page-head">
        <h1>{fee.invoiceNumber}</h1>
        <button className="secondary" onClick={() => navigate('')}>一覧へ戻る</button>
      </div>
      <dl className="details">
        <dt>状態</dt><dd><StatusBadge status={fee.status} /></dd>
        <dt>お名前</dt><dd>{fee.clientName ?? '—'}</dd>
        <dt>電話番号</dt><dd>{fee.clientPhone ?? '—'}</dd>
        <dt>メール</dt><dd>{fee.clientEmail ?? '—'}</dd>
        <dt>内容</dt><dd>{fee.lineItems.map(item => item.description).join('、')}</dd>
        <dt>金額</dt><dd>{yen(fee.totalAmount)}</dd>
        <dt>支払期限</dt><dd>{fee.dueDate}</dd>
        <dt>支払いリンク</dt>
        <dd>{fee.paymentLinkUrl
          ? <a href={fee.paymentLinkUrl} target="_blank" rel="noreferrer">{fee.paymentLinkUrl}</a>
          : (fee.paymentLinkStatus ?? '—')}</dd>
        <dt>SMS</dt><dd>{fee.smsDeliveryStatus ?? '—'}{fee.smsDeliveryFailureCode ? `（${fee.smsDeliveryFailureCode}）` : ''}</dd>
        <dt>メール送付</dt><dd>{fee.emailDeliveryStatus ?? '—'}</dd>
        {fee.paidAt ? (<><dt>支払日時</dt><dd>{new Date(fee.paidAt).toLocaleString('ja-JP')}</dd></>) : null}
        {fee.notes ? (<><dt>メモ</dt><dd className="pre">{fee.notes}</dd></>) : null}
      </dl>
      {notice ? <p className="notice">{notice}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {open ? (
        <div className="actions">
          <button disabled={busy || !fee.clientPhone} onClick={() => void run(() => sendFee(fee.id, { sendSms: true, sendEmail: false }), 'SMSを送りました。')}>
            SMSを再送
          </button>
          <button disabled={busy || !fee.clientEmail} className="secondary" onClick={() => void run(() => sendFee(fee.id, { sendSms: false, sendEmail: true }), 'メールを送りました。')}>
            メールを再送
          </button>
          <button disabled={busy} className="secondary" onClick={() => {
            if (window.confirm('現金や振込で受け取った分として、支払い済みにしますか？')) {
              void run(() => fulfillFee(fee.id), '支払い済みにしました。')
            }
          }}>
            支払い済みにする
          </button>
          <button disabled={busy} className="danger" onClick={() => {
            const reason = window.prompt('取り消す理由を入力してください')
            if (reason?.trim()) void run(() => voidFee(fee.id, reason.trim()), '取り消しました。')
          }}>
            取り消す
          </button>
        </div>
      ) : null}
    </section>
  )
}
