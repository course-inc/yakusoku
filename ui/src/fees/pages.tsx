import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import {
  ConfirmButton,
  Details,
  ErrorText,
  Field,
  Hint,
  LoadError,
  MessageBox,
  Metric,
  Metrics,
  PageHeader,
  Panel,
  PanelTitle,
  Problems,
  StatusPill,
  SuccessText,
} from '@/components/page'
import { cn } from '@/lib/utils'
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
  return <StatusPill status={status} label={statusLabel(status)} />
}

/** Columns the list hides on a phone, as before: state and amount. */
const WIDE_ONLY = 'hidden sm:table-cell'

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
    <section className="grid gap-4">
      <PageHeader
        title="キャンセル料"
        description="キャンセル料の請求を作って送り、入金を確認します。"
        actions={(
          <>
            <Button variant="outline" onClick={() => navigate('results')}>月次実績</Button>
            <Button variant="outline" onClick={() => navigate('weekly-email')}>週次メール</Button>
            <Button variant="outline" onClick={() => navigate('templates')}>文面の雛形</Button>
            <Button variant="outline" onClick={() => navigate('payment-page')}>支払いページのロゴ</Button>
            <Button onClick={() => navigate('new')}>請求を作る</Button>
          </>
        )}
      />
      <Metrics>
        <Metric label="表示中" value={`${summary.count} 件`} />
        <Metric label="未入金" value={yen(summary.unpaid)} tone={summary.unpaid > 0 ? 'warning' : undefined} />
        <Metric label="期限すぎ" value={`${summary.overdue} 件`} tone={summary.overdue > 0 ? 'danger' : undefined} />
        <Metric label="入金ずみ" value={yen(summary.paid)} tone="success" />
      </Metrics>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <Label htmlFor="fee-status-filter">状態</Label>
          <Select
            items={[{ label: 'すべて', value: 'all' }, ...FEE_STATUSES.map(value => ({ label: statusLabel(value), value }))]}
            value={status}
            onValueChange={value => setStatus(value as typeof status)}
          >
            <SelectTrigger id="fee-status-filter" className="min-w-36 bg-card"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">すべて</SelectItem>
              {FEE_STATUSES.map(value => <SelectItem key={value} value={value}>{statusLabel(value)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setReload(n => n + 1)}>読み直す</Button>
      </div>
      {error ? (
        <LoadError message={error} onRetry={() => setReload(n => n + 1)} />
      ) : items === null ? <p>請求を読み込んでいます…</p>
        : visible.length === 0 ? (
          <div className="rounded-lg border border-dashed bg-card p-7 text-center">
            <strong>キャンセル料の請求はありません</strong>
            <p className="mt-1.5 text-sm text-muted-foreground">請求を作ると、ここに出ます。</p>
          </div>
        ) : (
          <div className="rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-3">請求番号</TableHead>
                  <TableHead className="px-3">請求先</TableHead>
                  <TableHead className={cn('px-3', WIDE_ONLY)}>状態</TableHead>
                  <TableHead className="px-3">支払い期限</TableHead>
                  <TableHead className={cn('px-3 text-right', WIDE_ONLY)}>請求額</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(item => (
                  <TableRow key={item.id} className="cursor-pointer" onClick={() => navigate(`fees/${encodeURIComponent(item.id)}`)}>
                    <TableCell className="px-3 py-2.5 font-semibold">{item.invoiceNumber}</TableCell>
                    <TableCell className="px-3 py-2.5 whitespace-normal">{item.clientName ?? item.billTo?.snapshot?.name ?? item.clientId ?? '—'}</TableCell>
                    <TableCell className={cn('px-3 py-2.5', WIDE_ONLY)}><StatusBadge status={item.status} /></TableCell>
                    <TableCell className="px-3 py-2.5">{item.dueDate.slice(0, 10)}</TableCell>
                    <TableCell className={cn('px-3 py-2.5 text-right tabular-nums', WIDE_ONLY)}>{yen(item.totalAmount, item.currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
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
    <MessageBox label={label} subject={subject} text={text}>
      {sms ? (
        <Hint>
          {smsCharacterCount(text)}文字・{smsPartCount(text)}通ぶんとして送られます（70文字までが1通、こえると67文字ごとに1通）。
        </Hint>
      ) : null}
      {hint ? <Hint>{hint}</Hint> : null}
    </MessageBox>
  )
}

/** A checkbox with its title and one line under it. */
function CheckOption({ id, checked, onChange, title, detail, className }: {
  id: string
  checked: boolean
  onChange: (checked: boolean) => void
  title: string
  detail: string
  className?: string
}) {
  return (
    // The whole box is the label, so a click anywhere in it toggles.
    <Label htmlFor={id} className={cn('flex cursor-pointer items-start gap-3', className)}>
      <Checkbox id={id} checked={checked} onCheckedChange={value => onChange(value === true)} className="mt-0.5" />
      <span className="grid gap-1 leading-snug">
        <strong>{title}</strong>
        <span className="font-normal text-muted-foreground">{detail}</span>
      </span>
    </Label>
  )
}

/** Field's standard email wording: Radix Select has no empty value. */
const STANDARD_EMAIL = '__standard__'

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
    <section className="mx-auto grid max-w-[760px] gap-4">
      <PageHeader
        title="キャンセル料の請求"
        description="支払いリンク付きの請求書を作って、選んだ方法で知らせます。"
        actions={<Button variant="outline" onClick={() => navigate('')}>一覧へ</Button>}
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>作れませんでした</AlertTitle>
          <AlertDescription><p>{error}</p></AlertDescription>
        </Alert>
      ) : null}

      {recovery && !created ? (
        <Alert variant="warning">
          <AlertTitle>前回の請求作成を確認してください</AlertTitle>
          <AlertDescription>
            <p>{recovery.invoiceId
              ? '請求書はできていますが、最初のお知らせの結果を確認できていません。元の内容を変えずに、同じ初回処理を確認してください。'
              : '前回の請求作成結果を確認できていません。元の内容を変えずに、同じ処理をやり直してください。'}</p>
            <Button disabled={submitting} onClick={() => setPending(recovery.submission)}>同じ内容でやり直す</Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {created && deliveryError ? (
        <Alert variant="warning">
          <AlertTitle>請求書は作れました</AlertTitle>
          <AlertDescription>
            <p>{deliveryUncertain
              ? `${deliveryError}。最初の送信結果を確認できませんでした。同じ初回処理をもう一度確認します。`
              : `${deliveryError}。請求書はできているので、送信だけやり直します。`}</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={resending || patching || (needsEmailFix && !emailFixed)} onClick={() => void resend()}>
                {resending ? '送り直しています…' : deliveryUncertain ? '初回の送信をもう一度確認する' : '送信だけやり直す'}
              </Button>
              <Button variant="outline" onClick={() => navigate(`fees/${encodeURIComponent(created.id)}`)}>請求の画面へ</Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {created && deliveryError && needsEmailFix ? (
        <form onSubmit={fixEmail}>
          <Panel>
            <PanelTitle>メールの送り先を直す</PanelTitle>
            <p className="text-sm text-muted-foreground">メールの送信が送り先のエラーで失敗しました。この請求書の送り先を直してから、もう一度送ってください。</p>
            <Field label="送信先メールアドレス" htmlFor="fix-email">
              <Input id="fix-email" type="email" required value={emailDraft} disabled={patching || resending}
                onChange={e => { setEmailDraft(e.target.value); setEmailFixed(false); setPatchError(null) }} />
            </Field>
            {patchError ? <ErrorText>{patchError}</ErrorText> : null}
            {emailFixed ? <SuccessText>送り先を直しました。「送信だけやり直す」で送ってください。</SuccessText> : null}
            <div><Button type="submit" disabled={patching || resending}>{patching ? '変更中…' : '変更する'}</Button></div>
          </Panel>
        </form>
      ) : null}

      <form onSubmit={review}>
        <fieldset className="grid min-w-0 gap-4" disabled={locked}>
          <Panel>
            <div className="space-y-1">
              <PanelTitle>キャンセルの内容</PanelTitle>
              <p className="text-sm text-muted-foreground">対象・金額・理由を、記録と同じにします。</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="対象の予約・注文" htmlFor="fee-reference">
                <Input id="fee-reference" placeholder="RSV-1001 / ORD-1001" value={input.reference} onChange={e => update('reference', e.target.value)} />
              </Field>
              <Field label="キャンセル料（円）" htmlFor="fee-amount">
                <Input id="fee-amount" type="number" min={0} step={1} required value={input.amount} onChange={e => update('amount', Number(e.target.value))} />
              </Field>
              <Field label="税額（円）" htmlFor="fee-tax">
                <Input id="fee-tax" type="number" min={0} step={1} value={input.taxAmount} onChange={e => update('taxAmount', Number(e.target.value))} />
              </Field>
              <Field label="理由" htmlFor="fee-reason">
                <Input id="fee-reason" placeholder="当日キャンセル" value={input.reason} onChange={e => update('reason', e.target.value)} />
              </Field>
            </div>
            <Field label="備考" htmlFor="fee-notes">
              <Textarea id="fee-notes" rows={3} placeholder="お客さまに伝える補足" value={input.notes} onChange={e => update('notes', e.target.value)} />
            </Field>
          </Panel>

          <Panel>
            <PanelTitle>請求先</PanelTitle>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="請求先の名前"
                htmlFor="fee-name"
                hint="候補を選ぶと、名前と連絡先が入ります。請求書には表示された名前と連絡先だけが残り、顧客台帳は変わりません。"
              >
                <CustomerPicker
                  id="fee-name"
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
              </Field>
              <Field label="支払い期限" htmlFor="fee-due">
                <Input id="fee-due" type="date" required value={input.dueDate} onChange={e => update('dueDate', e.target.value)} />
              </Field>
            </div>
          </Panel>

          <Panel>
            <div className="space-y-1">
              <PanelTitle>送る方法</PanelTitle>
              <p className="text-sm text-muted-foreground">請求書を作ると支払い用のURLができます。ここで選んだ方法でお客さまに知らせます。</p>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <CheckOption
                id="fee-send-email"
                checked={input.sendEmail}
                onChange={checked => update('sendEmail', checked)}
                title="メール"
                detail="請求書と支払いリンク"
                className={cn('rounded-lg border px-3 py-2.5', input.sendEmail && 'border-primary bg-accent')}
              />
              <CheckOption
                id="fee-send-sms"
                checked={input.sendSms}
                onChange={checked => update('sendSms', checked)}
                title="SMS"
                detail="短い支払いの案内"
                className={cn('rounded-lg border px-3 py-2.5', input.sendSms && 'border-primary bg-accent')}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="送り先のメール" htmlFor="fee-email">
                <Input id="fee-email" type="email" required={input.sendEmail} placeholder="guest@example.com" value={input.email} onChange={e => update('email', e.target.value)} />
              </Field>
              <Field label="送り先の電話番号" htmlFor="fee-phone" hint="請求先の連絡先として残ります。SMS を送らないときも入れられます。">
                <Input id="fee-phone" type="tel" required={input.sendSms} placeholder="09012345678" value={input.phone} onChange={e => update('phone', e.target.value)} />
              </Field>
            </div>
            {input.sendSms ? (
              <CheckOption
                id="fee-sms-consent"
                checked={input.smsConsent}
                onChange={checked => update('smsConsent', checked)}
                title="SMSの同意の確認"
                detail="受け取る人が、取引のSMSを受け取ることに同意しています。"
              />
            ) : null}
            {input.sendSms && smsTemplate ? (
              <>
                <Field
                  label="SMSの文面"
                  htmlFor="fee-sms-template"
                  hint="文面は一覧の「文面の雛形」で増やしたり直したりできます。SMS を送る権限がないアカウントでは、決まった文面で送られます。"
                >
                  <Select
                    items={templates.sms.map(template => ({ label: template.name, value: template.id }))}
                    value={smsTemplate.id}
                    onValueChange={value => setSmsTemplateId(value)}
                  >
                    <SelectTrigger id="fee-sms-template" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {templates.sms.map(template => <SelectItem key={template.id} value={template.id}>{template.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
                <MessagePreview label="送られるSMSの見本" text={renderTemplate(smsTemplate, previewValues, standIns)} sms />
              </>
            ) : null}
            {input.sendEmail ? (
              <>
                <Field label="メールの文面" htmlFor="fee-email-template" hint="文面は一覧の「文面の雛形」で増やしたり直したりできます。">
                  <Select
                    items={[{ label: '標準のメール', value: STANDARD_EMAIL }, ...templates.email.map(template => ({ label: template.name, value: template.id }))]}
                    value={emailTemplate?.id ?? STANDARD_EMAIL}
                    onValueChange={value => setEmailTemplateId(!value || value === STANDARD_EMAIL ? '' : value)}
                  >
                    <SelectTrigger id="fee-email-template" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={STANDARD_EMAIL}>標準のメール</SelectItem>
                      {templates.email.map(template => <SelectItem key={template.id} value={template.id}>{template.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
                {emailTemplate ? (
                  <MessagePreview
                    label="送られるメールの見本"
                    subject={renderSubject(emailTemplate.subject, previewValues)}
                    text={renderTemplate(emailTemplate, previewValues, standIns)}
                  />
                ) : null}
              </>
            ) : null}
            {templates.failed ? <Hint>保存したテンプレートを読み込めませんでした。用意されている文面から選べます。</Hint> : null}
          </Panel>

          {touched && problems.length > 0 ? <Problems problems={problems} /> : null}

          <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 shadow-sm">
            <div><span className="text-sm text-muted-foreground">請求の金額</span> <strong className="tabular-nums">{yen(input.amount + input.taxAmount)}</strong></div>
            <Button type="submit" disabled={submitting || created !== null}>送る内容を確認する</Button>
          </div>
        </fieldset>
      </form>

      <Dialog open={pending !== null} onOpenChange={open => { if (!open && !submitting) setPending(null) }}>
        {pending ? (
          <DialogContent
            showCloseButton={!submitting}
            className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-[560px]"
          >
            <DialogHeader>
              <DialogTitle>この内容で送ります</DialogTitle>
              <DialogDescription>送ると支払いリンクが相手に届きます。送る前に確かめてください。</DialogDescription>
            </DialogHeader>
            <Details
              className="py-1"
              items={[
                ['請求先', pending.recipientName],
                ['送り先', destinationSummary(pending)],
                ['送る方法', [pending.sendEmail ? 'メール' : null, pending.sendSms ? 'SMS' : null].filter(Boolean).join('・') || '送らない（リンクだけ作る）'],
                ['請求額（税込）', yen(pending.amount + pending.taxAmount)],
                ['支払い期限', pending.dueDate],
              ]}
            />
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
            {error ? <ErrorText>{error}</ErrorText> : null}
            <DialogFooter>
              <Button variant="outline" disabled={submitting} onClick={() => setPending(null)}>戻って直す</Button>
              <Button disabled={submitting} onClick={() => void send(pending)}>
                {submitting ? '作って送っています…' : '請求を作って送る'}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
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
      ? <LoadError message={loadError} onRetry={() => void load()} />
      : <p>請求を読み込んでいます…</p>
  }

  const status = displayStatus(fee)
  const open = isOpen(fee.status)
  const busy = delivering || voiding
  return (
    <section className="mx-auto grid max-w-[760px] gap-4">
      <PageHeader
        className="screen-only"
        eyebrow={fee.invoiceNumber}
        title={fee.clientName ?? fee.billTo?.snapshot?.name ?? fee.clientId ?? '—'}
        description={`作った日 ${fee.createdAt?.slice(0, 10) ?? '—'} · 支払い期限 ${fee.dueDate.slice(0, 10)}`}
        actions={(
          <>
            <Button variant="outline" onClick={() => navigate('')}>一覧へ</Button>
            <Button variant="outline" onClick={() => navigate('new')}>次のキャンセル料を作る</Button>
            {open ? (
              <ConfirmButton
                label="取り消す"
                busyLabel="取り消しています…"
                busy={voiding}
                disabled={busy}
                title="請求を取り消します"
                description="この請求を取り消します。取り消した請求は、元に戻せません。支払いリンクも使えなくなります。よろしいですか？"
                confirmLabel="取り消す"
                onConfirm={() => void cancelFee()}
              />
            ) : null}
          </>
        )}
      />

      <div className="screen-only">
        <Metrics>
          <Metric label="請求額" value={yen(fee.totalAmount, fee.currency)} />
          <Metric label="状態" value={statusLabel(status)} tone={status === 'Paid' ? 'success' : status === 'Void' ? undefined : 'warning'} />
          <Metric label="メール" value={deliveryStatusLabel(fee.emailDeliveryStatus)} />
          <Metric label="SMS" value={deliveryStatusLabel(fee.smsDeliveryStatus)} />
        </Metrics>
      </div>

      {notice ? (
        <Alert variant={notice.tone === 'success' ? 'success' : 'destructive'} className="screen-only" role="status">
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
      ) : null}
      {pendingOperation && !delivering ? (
        <Alert variant="warning" className="screen-only">
          <AlertDescription>前回の送信の結果を確認できていません。「リンクを作って送り直す」で同じ送信をもう一度確認します（二重には送られません）。</AlertDescription>
        </Alert>
      ) : null}
      {deliveryFailures(fee).map(failure => (
        <Alert key={failure.channel} variant="destructive" className="screen-only">
          <AlertTitle>{failure.label}を送れませんでした</AlertTitle>
          <AlertDescription><p>{failure.reason} 直したあと、この画面の「リンクを作って送り直す」で送り直せます。</p></AlertDescription>
        </Alert>
      ))}

      <Panel className="screen-only">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <PanelTitle>支払いと知らせ</PanelTitle>
          <div className="flex flex-wrap gap-2">
            {fee.paymentLinkUrl ? (
              <>
                <Button variant="outline" nativeButton={false} render={<a href={fee.paymentLinkUrl} target="_blank" rel="noreferrer" />}>
                  支払いページ
                </Button>
                <Button variant="outline" onClick={() => void copyLink(fee.paymentLinkUrl!)}>URLをコピー</Button>
              </>
            ) : null}
            <Button variant="outline" onClick={() => window.print()}>PDF</Button>
            {open ? (
              <Button disabled={busy} onClick={() => void deliver()}>
                {delivering ? '処理中…' : 'リンクを作って送り直す'}
              </Button>
            ) : null}
          </div>
        </div>
        <Details
          items={[
            ['支払いリンク', fee.paymentLinkStatus ?? (fee.paymentLinkUrl ? 'Ready' : 'まだ')],
            ['送り先のメール', recipientEmail(fee) ?? '—'],
            ['送り先の電話', recipientPhone(fee) ?? '—'],
            ['入金の日時', fee.paidAt ? new Date(fee.paidAt).toLocaleString('ja-JP') : '—'],
          ]}
        />
      </Panel>

      {open ? (
        <FeeUpdatePanel
          key={`${fee.status}-${fee.updatedAt ?? ''}`}
          fee={fee}
          disabled={busy || pendingOperation !== null}
          onUpdated={updated => { setFee(updated); void load() }}
          onNotice={setNotice}
        />
      ) : null}

      <Panel className="screen-only">
        <PanelTitle>請求の明細</PanelTitle>
        <LineItems fee={fee} />
        {fee.notes ? <pre className="rounded-md bg-background p-3 font-sans text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{fee.notes}</pre> : null}
      </Panel>

      <PrintableInvoice fee={fee} issuer={fee.issuerName ?? tenant.name} />
    </section>
  )
}

function LineItems({ fee }: { fee: FeeInvoice }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>内容</TableHead>
          <TableHead className="text-right">数量</TableHead>
          <TableHead className="text-right">単価</TableHead>
          <TableHead className="text-right">金額</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="tabular-nums">
        {fee.lineItems.map((item, index) => (
          <TableRow key={`${index}-${item.description}`} className="hover:bg-transparent">
            <TableCell className="whitespace-normal">{item.description}</TableCell>
            <TableCell className="text-right">{item.quantity}</TableCell>
            <TableCell className="text-right">{yen(item.unitPrice, fee.currency)}</TableCell>
            <TableCell className="text-right">{yen(item.amount ?? item.unitPrice * item.quantity, fee.currency)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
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
    <form className="screen-only" onSubmit={save}>
      <Panel>
        <div className="space-y-1">
          <PanelTitle>請求内容を更新</PanelTitle>
          <p className="text-sm text-muted-foreground">送信先のメールアドレスと備考だけを変更できます。状態の変更や送信は専用の操作で行います。</p>
        </div>
        <Field label="送信先メールアドレス" htmlFor="update-email">
          <Input id="update-email" type="email" value={email} disabled={disabled || saving} onChange={e => setEmail(e.target.value)} />
        </Field>
        <Field label="備考" htmlFor="update-notes">
          <Textarea id="update-notes" rows={4} value={notes} disabled={disabled || saving} onChange={e => setNotes(e.target.value)} />
        </Field>
        <div><Button type="submit" disabled={disabled || saving}>{saving ? '変更中…' : '変更する'}</Button></div>
      </Panel>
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
      {visibleNotes ? <pre>{visibleNotes}</pre> : null}
      {fee.paymentLinkUrl ? <p>お支払いページ: {fee.paymentLinkUrl}</p> : null}
      <p>状態: {statusLabel(displayStatus(fee))}{fee.paidAt ? `（入金 ${fee.paidAt.slice(0, 10)}）` : ''}</p>
    </div>
  )
}

/** The demo tenant only takes test addresses, and drops them unsent. */
function liveDemoProblems(email: string) {
  if (!isLiveDemo() || !email.trim() || isTestAddress(email)) return []
  return ['デモでは example.com のアドレスにしか送れません（実際には届きません）。']
}
