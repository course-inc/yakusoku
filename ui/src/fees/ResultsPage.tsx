import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { ErrorText, Field, Hint, LoadError, Metric, Metrics, PageHeader, Panel, Problems, SuccessText } from '@/components/page'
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
  sendDigestNow,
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
    <section className="grid gap-4">
      <PageHeader
        title="月次実績"
        description="請求を送った月ごとに、何件・いくら請求して、いくら回収できたかです。取り消した請求は数えません。"
        actions={<Button variant="outline" onClick={() => navigate('')}>キャンセル料に戻る</Button>}
      />
      {error ? (
        <LoadError message={error} onRetry={() => setReload(n => n + 1)} />
      ) : !summary || !total ? (
        <p>読み込んでいます…</p>
      ) : (
        <>
          <Metrics>
            <Metric label={`直近${SUMMARY_MONTHS}か月の請求`} value={`${total.sentCount} 件 / ${yen(total.billedAmount, summary.currency)}`} />
            <Metric label="回収済" value={yen(total.collectedAmount, summary.currency)} tone="success" />
            <Metric label="未回収" value={yen(total.unpaidAmount, summary.currency)} tone={total.unpaidAmount > 0 ? 'warning' : undefined} />
            <Metric label="回収率" value={rate(collectionRate(total))} />
          </Metrics>
          <Panel>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>送った月</TableHead>
                  <TableHead className="text-right">請求した人数</TableHead>
                  <TableHead className="text-right">請求額</TableHead>
                  <TableHead className="text-right">回収済</TableHead>
                  <TableHead className="text-right">未回収</TableHead>
                  <TableHead className="text-right">回収率</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="tabular-nums">
                {summary.months.map(month => (
                  <TableRow key={month.month}>
                    <TableCell>{monthLabel(month.month)}</TableCell>
                    <TableCell className="text-right">{month.sentCount} 件</TableCell>
                    <TableCell className="text-right">{yen(month.billedAmount, summary.currency)}</TableCell>
                    <TableCell className="text-right">{month.paidCount} 件 / {yen(month.collectedAmount, summary.currency)}</TableCell>
                    <TableCell className="text-right">{month.unpaidCount} 件 / {yen(month.unpaidAmount, summary.currency)}</TableCell>
                    <TableCell className="text-right">{rate(collectionRate(month))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Panel>
          <Hint>未回収は、送ったあとまだ支払われていない請求です（期限超過を含みます）。</Hint>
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
    <section className="mx-auto grid max-w-[760px] gap-4">
      <PageHeader
        title="週次メール"
        description="決めた曜日に、まだ支払われていない請求と、直近7日に支払われた請求の一覧をメールで送ります。メールの送信は Field が行います。"
        actions={<Button variant="outline" onClick={() => navigate('')}>キャンセル料に戻る</Button>}
      />
      <Panel>
        {loadError ? (
          <LoadError message={loadError} onRetry={() => setReload(n => n + 1)} />
        ) : settings ? (
          <DigestForm settings={settings} onSaved={setSettings} />
        ) : <p>読み込んでいます…</p>}
      </Panel>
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

  const [sending, setSending] = useState(false)
  const unsaved = enabled !== settings.enabled || weekday !== settings.weekday
    || recipientsText.trim() !== settings.recipients.join('\n')

  async function sendNow() {
    setDone(null)
    setError(null)
    setSending(true)
    try {
      const result = await sendDigestNow()
      if (result.failed.length > 0) {
        setError(`${result.failed.map(item => item.recipient).join('、')} に送れませんでした。${result.sent.length > 0 ? `${result.sent.join('、')} には送りました。` : ''}`)
      } else {
        setDone(`${result.sent.join('、')} に送りました。`)
      }
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 429
        ? '少し前に送ったばかりです。1分ほど待ってからもう一度押してください。'
        : reason instanceof ApiError && reason.status === 403
          ? 'このアカウントには週次メールを送る権限がありません。管理者に頼んでください。'
          : message(reason))
    } finally {
      setSending(false)
    }
  }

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
    <div className="grid gap-4">
      <div className="flex items-start gap-3">
        <Checkbox id="digest-enabled" checked={enabled} onCheckedChange={value => { setEnabled(value === true); setDone(null) }} />
        <Label htmlFor="digest-enabled" className="grid gap-1">
          <strong>週次メールを送る</strong>
          <span className="font-normal text-muted-foreground">はじめは送らない設定です。</span>
        </Label>
      </div>
      <Field label="送る曜日" htmlFor="digest-weekday" hint="日本時間の朝9時ごろに送ります。">
        <Select
          items={WEEKDAYS.map(day => ({ label: day.label, value: String(day.value) }))}
          value={String(weekday)}
          onValueChange={value => { setWeekday(Number(value)); setDone(null) }}
        >
          <SelectTrigger id="digest-weekday" className="w-full sm:w-60"><SelectValue /></SelectTrigger>
          <SelectContent>
            {WEEKDAYS.map(day => <SelectItem key={day.value} value={String(day.value)}>{day.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <Field label="送り先のメールアドレス" htmlFor="digest-recipients" hint={`1 行に 1 件、${DIGEST_MAX_RECIPIENTS} 件まで入れられます。`}>
        <Textarea
          id="digest-recipients"
          rows={4}
          placeholder={'front@example.com\nkeiri@example.com'}
          value={recipientsText}
          onChange={e => { setRecipientsText(e.target.value); setDone(null) }}
        />
      </Field>
      {touched && problems.length > 0 ? <Problems problems={problems} /> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {done ? <SuccessText>{done}</SuccessText> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={saving} onClick={() => void save()}>{saving ? '保存しています…' : '保存する'}</Button>
        <Button
          variant="outline"
          disabled={sending || saving || unsaved || settings.recipients.length === 0}
          onClick={() => void sendNow()}
        >
          {sending ? '送っています…' : '今すぐ送る'}
        </Button>
      </div>
      <Hint>
        {settings.recipients.length === 0
          ? '送り先を保存すると、今週の内容をすぐに送れます。'
          : unsaved
            ? '変更を保存してから送れます。'
            : '保存した送り先に、今週の内容をすぐに送ります。決めた曜日の送信はそのまま届きます。'}
      </Hint>
    </div>
  )
}
