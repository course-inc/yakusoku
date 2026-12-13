import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AuthTenant } from '../auth/session'
import { CustomerPicker } from './CustomerPicker'
import type { Customer } from './customers'
import { isLiveDemo } from '../demo/mode'
import { navigate } from '../navigate'
import { createFee, fulfillFee, getFee, listAllFees, sendFee, updateFee, voidFee } from './api'
import {
  addDays,
  buildSubmission,
  deliveryFailures,
  deliveryStatusLabel,
  destinationSummary,
  displayStatus,
  FEE_STATUSES,
  fulfillmentIssue,
  isInvalidEmailDestinationFailure,
  isOpen,
  isTestAddress,
  needsInitialFulfillment,
  newIdempotencyKey,
  recipientEmail,
  recipientPhone,
  resendChannels,
  statusLabel,
  summarize,
  today,
  validateNewFee,
  yen,
  type Delivery,
  type FeeInvoice,
  type FeeStatus,
  type NewFeeInput,
  type Submission,
} from './models'
import {
  clearCreateRecovery,
  clearDeliveryOperation,
  isUncertain,
  loadCreateRecovery,
  loadDeliveryOperation,
  PERSISTENCE_ERROR,
  saveCreateRecovery,
  saveDeliveryOperation,
  type CreateRecovery,
  type DeliveryOperation,
} from './recovery'
import {
  initialTemplate,
  listSavedTemplates,
  mergeTemplates,
  renderSubject,
  renderTemplate,
  smsCharacterCount,
  smsPartCount,
  type NotificationTemplate,
  type PreviewValues,
} from './templates'

function message(error: unknown, fallback = 'エラーが発生しました') {
  return error instanceof Error ? error.message : fallback
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`status status-${status.toLowerCase()}`}>{statusLabel(status)}</span>
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: 'warning' | 'danger' | 'success' }) {
  return (
    <div className={`metric${tone ? ` metric-${tone}` : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

/**
 * Runs one delivery operation durably: saved before it is sent, cleared on any
 * HTTP answer. A lost answer leaves it saved, so the next press replays it.
 */
async function runDelivery(tenantId: string, operation: DeliveryOperation) {
  if (!saveDeliveryOperation(tenantId, operation)) throw new Error(PERSISTENCE_ERROR)
  try {
    const result = operation.type === 'fulfill'
      ? await fulfillFee(operation.invoiceId)
      : await sendFee(operation.invoiceId, operation.key, { sendEmail: operation.sendEmail, sendSms: operation.sendSms })
    clearDeliveryOperation(tenantId, operation.invoiceId)
    return result
  } catch (reason) {
    if (!isUncertain(reason)) clearDeliveryOperation(tenantId, operation.invoiceId)
    throw reason
  }
}

// --- list ------------------------------------------------------------------

export function FeeListPage() {
  const [status, setStatus] = useState<'all' | FeeStatus>('all')
  const [items, setItems] = useState<FeeInvoice[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    setError(null)
    listAllFees()
      .then(list => { if (!cancelled) setItems(list) })
      .catch(err => { if (!cancelled) setError(message(err)) })
    return () => { cancelled = true }
  }, [reload])

  const businessDate = today()
  const displayed = useMemo(
    () => (items ?? []).map(item => ({ ...item, status: displayStatus(item, businessDate) })),
    [items, businessDate],
  )
  const visible = status === 'all' ? displayed : displayed.filter(item => item.status === status)
  const summary = summarize(visible, businessDate)

  return (
    <section className="stack">
      <div className="page-head">
        <div>
          <h1>キャンセル料</h1>
          <p className="muted">キャンセル料の請求を作って送り、入金を確認します。</p>
        </div>
        <div className="actions tight">
          <button className="secondary" onClick={() => navigate('results')}>月次実績</button>
          <button className="secondary" onClick={() => navigate('weekly-email')}>週次メール</button>
          <button className="secondary" onClick={() => navigate('templates')}>文面の雛形</button>
          <button className="secondary" onClick={() => navigate('payment-page')}>支払いページのロゴ</button>
          <button onClick={() => navigate('new')}>請求を作る</button>
        </div>
      </div>
      <div className="metrics">
        <Metric label="表示中" value={`${summary.count} 件`} />
        <Metric label="未入金" value={yen(summary.unpaid)} tone={summary.unpaid > 0 ? 'warning' : undefined} />
        <Metric label="期限すぎ" value={`${summary.overdue} 件`} tone={summary.overdue > 0 ? 'danger' : undefined} />
        <Metric label="入金ずみ" value={yen(summary.paid)} tone="success" />
      </div>
      <div className="toolbar">
        <label className="filter">
          状態
          <select value={status} onChange={e => setStatus(e.target.value as typeof status)}>
            <option value="all">すべて</option>
            {FEE_STATUSES.map(value => <option key={value} value={value}>{statusLabel(value)}</option>)}
          </select>
        </label>
        <button className="link" onClick={() => setReload(n => n + 1)}>読み直す</button>
      </div>
      {error ? (
        <div className="error">{error} <button className="link" onClick={() => setReload(n => n + 1)}>もう一度</button></div>
      ) : items === null ? <p>請求を読み込んでいます…</p>
        : visible.length === 0 ? (
          <div className="empty">
            <strong>キャンセル料の請求はありません</strong>
            <p className="muted">請求を作ると、ここに出ます。</p>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr><th>請求番号</th><th>請求先</th><th>状態</th><th>支払い期限</th><th className="num">請求額</th></tr>
            </thead>
            <tbody>
              {visible.map(item => (
                <tr key={item.id} onClick={() => navigate(`fees/${encodeURIComponent(item.id)}`)}>
                  <td><strong>{item.invoiceNumber}</strong></td>
                  <td>{item.clientName ?? item.billTo?.snapshot?.name ?? item.clientId ?? '—'}</td>
                  <td><StatusBadge status={item.status} /></td>
                  <td>{item.dueDate.slice(0, 10)}</td>
                  <td className="num">{yen(item.totalAmount, item.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </section>
  )
}

// --- new -------------------------------------------------------------------

function MessagePreview({ label, hint, subject, text, sms = false }: {
  label: string
  hint?: string
  subject?: string
  text: string
  sms?: boolean
}) {
  return (
    <div className="message-preview">
      <strong>{label}</strong>
      {subject ? <p className="message-preview-subject">{subject}</p> : null}
      <pre>{text}</pre>
      {sms ? (
        <span className="hint">
          {smsCharacterCount(text)}文字・{smsPartCount(text)}通ぶんとして送られます（70文字までが1通、こえると67文字ごとに1通）。
        </span>
      ) : null}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  )
}

const PREVIEW_STAND_IN_NUMBER = '（請求書番号は作ったときに決まります）'

function useTemplates() {
  const [saved, setSaved] = useState<{ sms: NotificationTemplate[]; email: NotificationTemplate[] }>({ sms: [], email: [] })
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    Promise.all([listSavedTemplates('sms'), listSavedTemplates('email')])
      .then(([sms, email]) => { if (!cancelled) setSaved({ sms, email }) })
      .catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [])
  const sms = useMemo(() => mergeTemplates('sms', saved.sms), [saved.sms])
  const email = useMemo(() => mergeTemplates('email', saved.email), [saved.email])
  return { sms, email, failed }
}

export function NewFeePage({ tenant }: { tenant: AuthTenant }) {
  const tenantId = tenant.id
  const company = tenant.name
  const [input, setInput] = useState<NewFeeInput>(() => ({
    name: '',
    phone: '',
    email: '',
    reference: '',
    reason: '',
    amount: 5000,
    taxAmount: 0,
    dueDate: addDays(today(), 7),
    notes: '',
    sendSms: false,
    sendEmail: true,
    smsConsent: false,
  }))
  const templates = useTemplates()
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [smsTemplateId, setSmsTemplateId] = useState<string | null>(null)
  // Email starts on Field's standard wording unless the facility saved a default.
  const [emailTemplateId, setEmailTemplateId] = useState<string | null>(null)
  const smsTemplate = templates.sms.find(item => item.id === smsTemplateId) ?? initialTemplate(templates.sms)
  const emailTemplate = emailTemplateId === null
    ? templates.email.find(item => item.isDefault) ?? null
    : templates.email.find(item => item.id === emailTemplateId) ?? null

  const [touched, setTouched] = useState(false)
  const problems = useMemo(() => [...validateNewFee(input), ...liveDemoProblems(input.email)], [input])
  const [recovery, setRecovery] = useState<CreateRecovery | null>(() => loadCreateRecovery(tenantId))
  const [pending, setPending] = useState<Submission | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<FeeInvoice | null>(null)
  const [sentWith, setSentWith] = useState<Delivery | null>(null)
  const [deliveryError, setDeliveryError] = useState<string | null>(null)
  const [deliveryUncertain, setDeliveryUncertain] = useState(false)
  const [resending, setResending] = useState(false)
  const [emailDraft, setEmailDraft] = useState('')
  const [patching, setPatching] = useState(false)
  const [patchError, setPatchError] = useState<string | null>(null)
  const [emailFixed, setEmailFixed] = useState(false)

  useEffect(() => {
    if (created && isInvalidEmailDestinationFailure(created)) setEmailDraft(recipientEmail(created) ?? '')
  }, [created])

  function update<K extends keyof NewFeeInput>(key: K, value: NewFeeInput[K]) {
    setInput(current => ({ ...current, [key]: value }))
  }

  const previewValues: PreviewValues = {
    company,
    amount: String(input.amount + input.taxAmount),
    dueDate: input.dueDate,
    customerName: input.name.trim() || 'お客様',
    reservation: input.reference.trim(),
  }
  const pendingPreview = (submission: Submission): PreviewValues => ({
    company,
    amount: String(submission.amount + submission.taxAmount),
    dueDate: submission.dueDate,
    customerName: submission.recipientName,
    reservation: submission.reservation ?? '',
  })
  const standIns = { invoiceNumber: PREVIEW_STAND_IN_NUMBER, contact: company || '請求元' }

  function review(event: FormEvent) {
    event.preventDefault()
    if (recovery) {
      setPending(recovery.submission)
      return
    }
    setTouched(true)
    setError(null)
    if (problems.length > 0) return
    setPending(buildSubmission(input, {
      smsMessage: smsTemplate?.body,
      emailTemplate: emailTemplate ? { subject: emailTemplate.subject, body: emailTemplate.body } : undefined,
    }))
  }

  /** After create and the first delivery: done, or say what is left. */
  function settle(fee: FeeInvoice, delivery: Delivery) {
    setCreated(fee)
    const issue = fulfillmentIssue(fee, delivery)
    if (issue) {
      setDeliveryError(issue)
      return
    }
    navigate(`fees/${encodeURIComponent(fee.id)}`)
  }

  async function send(submission: Submission) {
    const current: CreateRecovery = recovery ?? { key: newIdempotencyKey(), submission }
    // Saved before dispatch: a lost answer must replay this key and body, never mint a second invoice.
    if (!saveCreateRecovery(tenantId, current)) {
      setError(PERSISTENCE_ERROR)
      return
    }
    const replay = recovery !== null
    setRecovery(current)
    setSubmitting(true)
    setError(null)
    setDeliveryError(null)
    const delivery = { sendEmail: current.submission.sendEmail, sendSms: current.submission.sendSms }
    let fee: FeeInvoice
    try {
      fee = await createFee(current.submission, current.key)
    } catch (reason) {
      if (!replay && !isUncertain(reason)) {
        clearCreateRecovery(tenantId)
        setRecovery(null)
        setPending(null)
      }
      setError(message(reason, '請求書を作れませんでした'))
      setSubmitting(false)
      return
    }
    const withInvoice = { ...current, invoiceId: fee.id }
    saveCreateRecovery(tenantId, withInvoice)
    setRecovery(withInvoice)
    setPending(null)
    setCreated(fee)
    setSentWith(delivery)
    try {
      let result = fee
      if (isOpen(fee.status)) {
        const saved = loadDeliveryOperation(tenantId, fee.id)
        if (saved) result = await runDelivery(tenantId, saved)
        else if (needsInitialFulfillment(fee, delivery)) {
          result = await runDelivery(tenantId, { invoiceId: fee.id, type: 'fulfill', key: newIdempotencyKey(), ...delivery })
        }
      } else {
        clearDeliveryOperation(tenantId, fee.id)
      }
      // The invoice exists and its first delivery has a definite answer: from here
      // on the detail screen can resend, so there is nothing left to replay.
      clearCreateRecovery(tenantId)
      setRecovery(null)
      setDeliveryUncertain(false)
      settle(result, delivery)
    } catch (reason) {
      const stillPending = loadDeliveryOperation(tenantId, fee.id) !== null
      setDeliveryUncertain(stillPending)
      if (!stillPending) {
        clearCreateRecovery(tenantId)
        setRecovery(null)
      }
      setDeliveryError(message(reason, '知らせを送れませんでした'))
    } finally {
      setSubmitting(false)
    }
  }

  /** The invoice survived; only the delivery failed. Never create it a second time. */
  async function resend() {
    if (!created || !sentWith || resending) return
    const operation = loadDeliveryOperation(tenantId, created.id)
      ?? { invoiceId: created.id, type: 'send' as const, key: newIdempotencyKey(), ...sentWith }
    setResending(true)
    try {
      const result = await runDelivery(tenantId, operation)
      clearCreateRecovery(tenantId)
      setRecovery(null)
      setDeliveryUncertain(false)
      setEmailFixed(false)
      setDeliveryError(null)
      settle(result, { sendEmail: operation.sendEmail, sendSms: operation.sendSms })
    } catch (reason) {
      setDeliveryUncertain(loadDeliveryOperation(tenantId, created.id) !== null)
      setDeliveryError(message(reason, '知らせを送れませんでした'))
    } finally {
      setResending(false)
    }
  }

  async function fixEmail(event: FormEvent) {
    event.preventDefault()
    if (!created || patching) return
    const email = emailDraft.trim()
    if (!email) {
      setPatchError('送信先メールアドレスを空にすることはできません。')
      return
    }
    setPatching(true)
    setPatchError(null)
    try {
      const updated = await updateFee(created.id, { clientEmail: email })
      if (recipientEmail(updated)?.trim() !== email) {
        setPatchError('直した送り先をサーバーで確認できませんでした。請求書を確認して、もう一度やり直してください。')
        return
      }
      setCreated(updated)
      setEmailFixed(true)
    } catch (reason) {
      setPatchError(isUncertain(reason)
        ? '送り先の変更結果を確認できませんでした。同じ内容のまま、もう一度確認してください。'
        : message(reason))
    } finally {
      setPatching(false)
    }
  }

  const needsEmailFix = created !== null && !deliveryUncertain && isInvalidEmailDestinationFailure(created)
  const locked = recovery !== null || created !== null

  return (
    <section className="stack narrow">
      <div className="page-head">
        <div>
          <h1>キャンセル料の請求</h1>
          <p className="muted">支払いリンク付きの請求書を作って、選んだ方法で知らせます。</p>
        </div>
        <button className="secondary" onClick={() => navigate('')}>一覧へ</button>
      </div>

      {error ? <div className="alert danger"><strong>作れませんでした</strong><p>{error}</p></div> : null}

      {recovery && !created ? (
        <div className="alert warning">
          <strong>前回の請求作成を確認してください</strong>
          <p>{recovery.invoiceId
            ? '請求書はできていますが、最初のお知らせの結果を確認できていません。元の内容を変えずに、同じ初回処理を確認してください。'
            : '前回の請求作成結果を確認できていません。元の内容を変えずに、同じ処理をやり直してください。'}</p>
          <button disabled={submitting} onClick={() => setPending(recovery.submission)}>同じ内容でやり直す</button>
        </div>
      ) : null}

      {created && deliveryError ? (
        <div className="alert warning">
          <strong>請求書は作れました</strong>
          <p>{deliveryUncertain
            ? `${deliveryError}。最初の送信結果を確認できませんでした。同じ初回処理をもう一度確認します。`
            : `${deliveryError}。請求書はできているので、送信だけやり直します。`}</p>
          <div className="actions tight">
            <button disabled={resending || patching || (needsEmailFix && !emailFixed)} onClick={() => void resend()}>
              {resending ? '送り直しています…' : deliveryUncertain ? '初回の送信をもう一度確認する' : '送信だけやり直す'}
            </button>
            <button className="secondary" onClick={() => navigate(`fees/${encodeURIComponent(created.id)}`)}>請求の画面へ</button>
          </div>
        </div>
      ) : null}

      {created && deliveryError && needsEmailFix ? (
        <form className="panel form" onSubmit={fixEmail}>
          <h2>メールの送り先を直す</h2>
          <p className="muted">メールの送信が送り先のエラーで失敗しました。この請求書の送り先を直してから、もう一度送ってください。</p>
          <label>送信先メールアドレス
            <input type="email" required value={emailDraft} disabled={patching || resending}
              onChange={e => { setEmailDraft(e.target.value); setEmailFixed(false); setPatchError(null) }} />
          </label>
          {patchError ? <p className="error">{patchError}</p> : null}
          {emailFixed ? <p className="notice">送り先を直しました。「送信だけやり直す」で送ってください。</p> : null}
          <div><button type="submit" disabled={patching || resending}>{patching ? '変更中…' : '変更する'}</button></div>
        </form>
      ) : null}

      <form className="stack" onSubmit={review}>
        <fieldset className="plain" disabled={locked}>
          <div className="panel form">
            <h2>キャンセルの内容</h2>
            <p className="muted">対象・金額・理由を、記録と同じにします。</p>
            <div className="grid">
              <label>対象の予約・注文<input placeholder="RSV-1001 / ORD-1001" value={input.reference} onChange={e => update('reference', e.target.value)} /></label>
              <label>キャンセル料（円）
                <input type="number" min={0} step={1} required value={input.amount} onChange={e => update('amount', Number(e.target.value))} />
              </label>
              <label>税額（円）
                <input type="number" min={0} step={1} value={input.taxAmount} onChange={e => update('taxAmount', Number(e.target.value))} />
              </label>
              <label>理由<input placeholder="当日キャンセル" value={input.reason} onChange={e => update('reason', e.target.value)} /></label>
            </div>
            <label>備考<textarea rows={3} placeholder="お客さまに伝える補足" value={input.notes} onChange={e => update('notes', e.target.value)} /></label>
          </div>

          <div className="panel form">
            <h2>請求先</h2>
            <div className="grid">
              <label>請求先の名前
                <CustomerPicker
                  name={input.name}
                  customer={customer}
                  disabled={locked}
                  onNameChange={name => update('name', name)}
                  onSelect={picked => {
                    setCustomer(picked)
                    if (picked) {
                      setInput(current => ({ ...current, name: picked.name, email: picked.email ?? '', phone: picked.phone ?? '' }))
                    }
                  }}
                />
                <small className="hint">候補を選ぶと、名前と連絡先が入ります。請求書には表示された名前と連絡先だけが残り、顧客台帳は変わりません。</small>
              </label>
              <label>支払い期限<input type="date" required value={input.dueDate} onChange={e => update('dueDate', e.target.value)} /></label>
            </div>
          </div>

          <div className="panel form">
            <h2>送る方法</h2>
            <p className="muted">請求書を作ると支払い用のURLができます。ここで選んだ方法でお客さまに知らせます。</p>
            <div className="choices">
              <label className={`choice${input.sendEmail ? ' selected' : ''}`}>
                <input type="checkbox" checked={input.sendEmail} onChange={e => update('sendEmail', e.target.checked)} />
                <span><strong>メール</strong><small>請求書と支払いリンク</small></span>
              </label>
              <label className={`choice${input.sendSms ? ' selected' : ''}`}>
                <input type="checkbox" checked={input.sendSms} onChange={e => update('sendSms', e.target.checked)} />
                <span><strong>SMS</strong><small>短い支払いの案内</small></span>
              </label>
            </div>
            <div className="grid">
              <label>送り先のメール
                <input type="email" required={input.sendEmail} placeholder="guest@example.com" value={input.email} onChange={e => update('email', e.target.value)} />
              </label>
              <label>送り先の電話番号
                <input type="tel" required={input.sendSms} placeholder="09012345678" value={input.phone} onChange={e => update('phone', e.target.value)} />
                <small className="hint">請求先の連絡先として残ります。SMS を送らないときも入れられます。</small>
              </label>
            </div>
            {input.sendSms ? (
              <label className="check">
                <input type="checkbox" checked={input.smsConsent} onChange={e => update('smsConsent', e.target.checked)} />
                <span><strong>SMSの同意の確認</strong><br /><small>受け取る人が、取引のSMSを受け取ることに同意しています。</small></span>
              </label>
            ) : null}
            {input.sendSms && smsTemplate ? (
              <>
                <label>SMSの文面
                  <select value={smsTemplate.id} onChange={e => setSmsTemplateId(e.target.value)}>
                    {templates.sms.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
                  </select>
                  <small className="hint">文面は一覧の「文面の雛形」で増やしたり直したりできます。SMS を送る権限がないアカウントでは、決まった文面で送られます。</small>
                </label>
                <MessagePreview label="送られるSMSの見本" text={renderTemplate(smsTemplate, previewValues, standIns)} sms />
              </>
            ) : null}
            {input.sendEmail ? (
              <>
                <label>メールの文面
                  <select value={emailTemplate?.id ?? ''} onChange={e => setEmailTemplateId(e.target.value)}>
                    <option value="">標準のメール</option>
                    {templates.email.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
                  </select>
                  <small className="hint">文面は一覧の「文面の雛形」で増やしたり直したりできます。</small>
                </label>
                {emailTemplate ? (
                  <MessagePreview
                    label="送られるメールの見本"
                    subject={renderSubject(emailTemplate.subject, previewValues)}
                    text={renderTemplate(emailTemplate, previewValues, standIns)}
                  />
                ) : null}
              </>
            ) : null}
            {templates.failed ? <p className="hint">保存したテンプレートを読み込めませんでした。用意されている文面から選べます。</p> : null}
          </div>

          {touched && problems.length > 0 ? (
            <ul className="alert danger">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
          ) : null}

          <div className="sticky-submit">
            <div><span className="muted">請求の金額</span> <strong>{yen(input.amount + input.taxAmount)}</strong></div>
            <button type="submit" disabled={submitting || created !== null}>送る内容を確認する</button>
          </div>
        </fieldset>
      </form>

      {pending ? (
        <div className="sheet-backdrop" onClick={() => { if (!submitting) setPending(null) }}>
          <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onClick={e => e.stopPropagation()}>
            <h2 id="confirm-title">この内容で送ります</h2>
            <p className="muted">送ると支払いリンクが相手に届きます。送る前に確かめてください。</p>
            <dl className="details">
              <dt>請求先</dt><dd>{pending.recipientName}</dd>
              <dt>送り先</dt><dd>{destinationSummary(pending)}</dd>
              <dt>送る方法</dt><dd>{[pending.sendEmail ? 'メール' : null, pending.sendSms ? 'SMS' : null].filter(Boolean).join('・') || '送らない（リンクだけ作る）'}</dd>
              <dt>請求額（税込）</dt><dd>{yen(pending.amount + pending.taxAmount)}</dd>
              <dt>支払い期限</dt><dd>{pending.dueDate}</dd>
            </dl>
            {pending.sendSms && pending.smsMessage ? (
              <MessagePreview
                label="送られるSMSの文面"
                hint="支払いのURLは請求書を作ったときに決まります。ここに出しているのは同じ長さの見本です。"
                text={renderTemplate({ channel: 'sms', body: pending.smsMessage }, pendingPreview(pending), standIns)}
                sms
              />
            ) : null}
            {pending.sendEmail && pending.emailTemplate ? (
              <MessagePreview
                label="送られるメールの文面"
                subject={renderSubject(pending.emailTemplate.subject, pendingPreview(pending))}
                text={renderTemplate({ channel: 'email', body: pending.emailTemplate.body }, pendingPreview(pending), standIns)}
              />
            ) : null}
            {error ? <p className="error">{error}</p> : null}
            <div className="actions">
              <button className="secondary" disabled={submitting} onClick={() => setPending(null)}>戻って直す</button>
              <button disabled={submitting} onClick={() => void send(pending)}>
                {submitting ? '作って送っています…' : '請求を作って送る'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}

// --- detail ----------------------------------------------------------------

async function copyToClipboard(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value)
    return
  }
  const textarea = document.createElement('textarea')
  textarea.value = value
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.append(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  textarea.remove()
  if (!copied) throw new Error('clipboard unavailable')
}

type Notice = { tone: 'success' | 'danger'; text: string }

export function FeeDetailPage({ id, tenant }: { id: string; tenant: AuthTenant }) {
  const tenantId = tenant.id
  const [fee, setFee] = useState<FeeInvoice | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [delivering, setDelivering] = useState(false)
  const [voiding, setVoiding] = useState(false)
  const [pendingOperation, setPendingOperation] = useState<DeliveryOperation | null>(() => loadDeliveryOperation(tenantId, id))
  const voidKey = useRef<string | null>(null)

  const load = useCallback(async () => {
    try {
      setFee(await getFee(id))
      setLoadError(null)
    } catch (err) {
      setLoadError(message(err))
    }
  }, [id])

  useEffect(() => { void load() }, [load])

  // A paid or void fee takes no more deliveries; drop a stale saved operation.
  useEffect(() => {
    if (fee && !isOpen(fee.status) && pendingOperation) {
      clearDeliveryOperation(tenantId, id)
      setPendingOperation(null)
    }
  }, [fee, pendingOperation, tenantId, id])

  async function deliver() {
    if (!fee || !isOpen(fee.status) || delivering) return
    const existing = loadDeliveryOperation(tenantId, id)
    const channels = existing ?? resendChannels(fee)
    const linkReady = fee.paymentLinkStatus === 'Ready' && Boolean(fee.paymentLinkUrl)
    // A link-only draft that later got an email: send to it, there is no first notice to fulfil.
    const addedEmailToLinkOnlyDraft = !existing && linkReady && fee.status === 'Draft'
      && channels.sendEmail && !channels.sendSms && !fee.emailDeliveryStatus
    const initial = !existing && !addedEmailToLinkOnlyDraft && needsInitialFulfillment(fee, channels)
    if (!existing && !addedEmailToLinkOnlyDraft && !initial && !channels.sendEmail && !channels.sendSms) {
      setNotice({ tone: 'danger', text: '送り先がありません。下の「請求内容を更新」でメールアドレスを入れてから送り直してください。' })
      return
    }
    const operation: DeliveryOperation = existing ?? {
      invoiceId: id,
      type: initial ? 'fulfill' : 'send',
      key: newIdempotencyKey(),
      sendEmail: channels.sendEmail,
      sendSms: channels.sendSms,
    }
    setDelivering(true)
    setNotice(null)
    setPendingOperation(operation)
    try {
      const result = await runDelivery(tenantId, operation)
      setFee(result)
      const issue = fulfillmentIssue(result, operation)
      setNotice(issue ? { tone: 'danger', text: issue } : { tone: 'success', text: '支払いリンクと知らせの状態を新しくしました。' })
      void load()
    } catch (reason) {
      setNotice({ tone: 'danger', text: message(reason, '送り直せませんでした') })
    } finally {
      setPendingOperation(loadDeliveryOperation(tenantId, id))
      setDelivering(false)
    }
  }

  async function cancelFee() {
    if (!fee || !isOpen(fee.status) || voiding) return
    if (!window.confirm('この請求を取り消します。取り消した請求は、元に戻せません。支払いリンクも使えなくなります。よろしいですか？')) return
    // One key per attempt: a retry after an unknown result replays the same void.
    voidKey.current ??= newIdempotencyKey()
    setVoiding(true)
    try {
      setFee(await voidFee(id, voidKey.current, 'yakusoku のキャンセル料の画面から取り消し'))
      voidKey.current = null
      setNotice({ tone: 'success', text: '請求を取り消しました。' })
      void load()
    } catch (reason) {
      setNotice({ tone: 'danger', text: message(reason, '取り消せませんでした') })
    } finally {
      setVoiding(false)
    }
  }

  async function copyLink(url: string) {
    try {
      await copyToClipboard(url)
      setNotice({ tone: 'success', text: '支払いURLをコピーしました。' })
    } catch {
      setNotice({ tone: 'danger', text: '支払いURLをコピーできませんでした。' })
    }
  }

  if (!fee) {
    return loadError
      ? <div className="error">{loadError} <button className="link" onClick={() => void load()}>もう一度</button></div>
      : <p>請求を読み込んでいます…</p>
  }

  const status = displayStatus(fee)
  const open = isOpen(fee.status)
  const busy = delivering || voiding
  return (
    <section className="stack narrow">
      <div className="page-head screen-only">
        <div>
          <p className="eyebrow">{fee.invoiceNumber}</p>
          <h1>{fee.clientName ?? fee.billTo?.snapshot?.name ?? fee.clientId ?? '—'}</h1>
          <p className="muted">作った日 {fee.createdAt?.slice(0, 10) ?? '—'} · 支払い期限 {fee.dueDate.slice(0, 10)}</p>
        </div>
        <div className="actions tight">
          <button className="secondary" onClick={() => navigate('')}>一覧へ</button>
          <button className="secondary" onClick={() => navigate('new')}>次のキャンセル料を作る</button>
          {open ? (
            <button className="danger" disabled={busy} onClick={() => void cancelFee()}>
              {voiding ? '取り消しています…' : '取り消す'}
            </button>
          ) : null}
        </div>
      </div>

      <div className="metrics screen-only">
        <Metric label="請求額" value={yen(fee.totalAmount, fee.currency)} />
        <Metric label="状態" value={statusLabel(status)} tone={status === 'Paid' ? 'success' : status === 'Void' ? undefined : 'warning'} />
        <Metric label="メール" value={deliveryStatusLabel(fee.emailDeliveryStatus)} />
        <Metric label="SMS" value={deliveryStatusLabel(fee.smsDeliveryStatus)} />
      </div>

      {notice ? <div className={`alert ${notice.tone} screen-only`} role="status">{notice.text}</div> : null}
      {pendingOperation && !delivering ? (
        <div className="alert warning screen-only">前回の送信の結果を確認できていません。「リンクを作って送り直す」で同じ送信をもう一度確認します（二重には送られません）。</div>
      ) : null}
      {deliveryFailures(fee).map(failure => (
        <div key={failure.channel} className="alert danger screen-only">
          <strong>{failure.label}を送れませんでした</strong>
          <p>{failure.reason} 直したあと、この画面の「リンクを作って送り直す」で送り直せます。</p>
        </div>
      ))}

      <div className="panel screen-only">
        <div className="panel-head">
          <h2>支払いと知らせ</h2>
          <div className="actions tight">
            {fee.paymentLinkUrl ? (
              <>
                <a className="button secondary" href={fee.paymentLinkUrl} target="_blank" rel="noreferrer">支払いページ</a>
                <button className="secondary" onClick={() => void copyLink(fee.paymentLinkUrl!)}>URLをコピー</button>
              </>
            ) : null}
            <button className="secondary" onClick={() => window.print()}>PDF</button>
            {open ? (
              <button disabled={busy} onClick={() => void deliver()}>
                {delivering ? '処理中…' : 'リンクを作って送り直す'}
              </button>
            ) : null}
          </div>
        </div>
        <dl className="details">
          <dt>支払いリンク</dt><dd>{fee.paymentLinkStatus ?? (fee.paymentLinkUrl ? 'Ready' : 'まだ')}</dd>
          <dt>送り先のメール</dt><dd>{recipientEmail(fee) ?? '—'}</dd>
          <dt>送り先の電話</dt><dd>{recipientPhone(fee) ?? '—'}</dd>
          <dt>入金の日時</dt><dd>{fee.paidAt ? new Date(fee.paidAt).toLocaleString('ja-JP') : '—'}</dd>
        </dl>
      </div>

      {open ? (
        <FeeUpdatePanel
          key={`${fee.status}-${fee.updatedAt ?? ''}`}
          fee={fee}
          disabled={busy || pendingOperation !== null}
          onUpdated={updated => { setFee(updated); void load() }}
          onNotice={setNotice}
        />
      ) : null}

      <div className="panel screen-only">
        <h2>請求の明細</h2>
        <LineItems fee={fee} />
        {fee.notes ? <pre className="notes">{fee.notes}</pre> : null}
      </div>

      <PrintableInvoice fee={fee} issuer={fee.issuerName ?? tenant.name} />
    </section>
  )
}

function LineItems({ fee }: { fee: FeeInvoice }) {
  return (
    <table className="table plain-rows">
      <thead><tr><th>内容</th><th className="num">数量</th><th className="num">単価</th><th className="num">金額</th></tr></thead>
      <tbody>
        {fee.lineItems.map((item, index) => (
          <tr key={`${index}-${item.description}`}>
            <td>{item.description}</td>
            <td className="num">{item.quantity}</td>
            <td className="num">{yen(item.unitPrice, fee.currency)}</td>
            <td className="num">{yen(item.amount ?? item.unitPrice * item.quantity, fee.currency)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Only the recipient email and the notes; status and sending have their own actions. */
function FeeUpdatePanel({ fee, disabled, onUpdated, onNotice }: {
  fee: FeeInvoice
  disabled: boolean
  onUpdated: (fee: FeeInvoice) => void
  onNotice: (notice: Notice) => void
}) {
  const [notes, setNotes] = useState(fee.notes ?? '')
  const [email, setEmail] = useState(fee.clientEmail ?? '')
  const [saving, setSaving] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    const trimmed = email.trim()
    if (!trimmed && fee.clientEmail?.trim()) {
      onNotice({ tone: 'danger', text: '送信先メールアドレスを空にすることはできません。' })
      return
    }
    setSaving(true)
    try {
      onUpdated(await updateFee(fee.id, { notes, ...(trimmed ? { clientEmail: trimmed } : {}) }))
      onNotice({ tone: 'success', text: '請求内容を変更しました。' })
    } catch (reason) {
      onNotice({ tone: 'danger', text: message(reason, '請求内容を変えられませんでした。') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="panel form screen-only" onSubmit={save}>
      <h2>請求内容を更新</h2>
      <p className="muted">送信先のメールアドレスと備考だけを変更できます。状態の変更や送信は専用の操作で行います。</p>
      <label>送信先メールアドレス<input type="email" value={email} disabled={disabled || saving} onChange={e => setEmail(e.target.value)} /></label>
      <label>備考<textarea rows={4} value={notes} disabled={disabled || saving} onChange={e => setNotes(e.target.value)} /></label>
      <div><button type="submit" disabled={disabled || saving}>{saving ? '変更中…' : '変更する'}</button></div>
    </form>
  )
}

/** The invoice as printed; the browser's print dialog saves it as a PDF. */
function PrintableInvoice({ fee, issuer }: { fee: FeeInvoice; issuer: string }) {
  const subtotal = fee.subtotalAmount ?? fee.lineItems.reduce((sum, item) => sum + (item.amount ?? item.unitPrice * item.quantity), 0)
  const visibleNotes = fee.notes?.split('\n').filter(line => !line.startsWith('[courseboard:')).join('\n').trim()
  return (
    <div className="print-only invoice-sheet">
      <h1>請求書</h1>
      <div className="invoice-meta">
        <div>
          <p className="invoice-to">{fee.clientName ?? fee.billTo?.snapshot?.name ?? ''} 様</p>
          {recipientEmail(fee) ? <p>{recipientEmail(fee)}</p> : null}
        </div>
        <div>
          <p>請求書番号　{fee.invoiceNumber}</p>
          <p>発行日　{fee.createdAt?.slice(0, 10) ?? today()}</p>
          <p>支払い期限　{fee.dueDate.slice(0, 10)}</p>
          <p className="invoice-issuer">{issuer}</p>
        </div>
      </div>
      <p className="invoice-total">ご請求額　{yen(fee.totalAmount, fee.currency)}</p>
      <LineItems fee={fee} />
      <dl className="invoice-sums">
        <dt>小計</dt><dd>{yen(subtotal, fee.currency)}</dd>
        <dt>税額</dt><dd>{yen(fee.taxAmount ?? 0, fee.currency)}</dd>
        <dt>合計</dt><dd>{yen(fee.totalAmount, fee.currency)}</dd>
      </dl>
      {visibleNotes ? <pre className="notes">{visibleNotes}</pre> : null}
      {fee.paymentLinkUrl ? <p>お支払いページ: {fee.paymentLinkUrl}</p> : null}
      <p className="muted">状態: {statusLabel(displayStatus(fee))}{fee.paidAt ? `（入金 ${fee.paidAt.slice(0, 10)}）` : ''}</p>
    </div>
  )
}

/** The demo tenant only takes test addresses, and drops them unsent. */
function liveDemoProblems(email: string) {
  if (!isLiveDemo() || !email.trim() || isTestAddress(email)) return []
  return ['デモでは example.com のアドレスにしか送れません（実際には届きません）。']
}
